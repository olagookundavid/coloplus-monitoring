package services

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
	"coloplus-backend/internal/ports"
)

// ActorSource builds the Actor a person would be on a request.
type ActorSource interface {
	ActorFor(ctx context.Context, user domain.User) (domain.Actor, error)
}

// DigestService sends each person one email a week about the last full week
// (Monday to Sunday), built from the same dashboard figures they can see in
// the app, so the digest never shows anyone more than their own screen does:
// the same site scope, published incidents only for the customer, and fuel
// only for those who may see it.
type DigestService struct {
	users     ports.UserRepository
	prefs     ports.DigestPreferenceRepository
	actors    ActorSource
	dashboard *DashboardService
	incidents ports.IncidentRepository
	notifier  *NotificationService
	clock     ports.Clock
	loc       *time.Location
	baseURL   string

	// registry and reports, when set, list the week's outages from the uptime
	// registry and count the daily reports still waiting for approval.
	registry *RegistryService
	reports  ports.ReportRepository
}

func NewDigestService(
	users ports.UserRepository, prefs ports.DigestPreferenceRepository, actors ActorSource, dashboard *DashboardService,
	incidents ports.IncidentRepository, notifier *NotificationService, clock ports.Clock, loc *time.Location, baseURL string,
) *DigestService {
	return &DigestService{
		users: users, prefs: prefs, actors: actors, dashboard: dashboard, incidents: incidents,
		notifier: notifier, clock: clock, loc: loc, baseURL: strings.TrimRight(baseURL, "/"),
	}
}

// WithRegistry makes the digest list the week's outages from the uptime
// registry (cause and incident reference) and count the reports still waiting
// for approval (DECISIONS 081).
func (s *DigestService) WithRegistry(r *RegistryService, reports ports.ReportRepository) *DigestService {
	s.registry, s.reports = r, reports
	return s
}

// Preference says whether the caller gets the weekly digest.
func (s *DigestService) Preference(ctx context.Context, actor domain.Actor) (bool, error) {
	if !actor.Can(domain.PermAlertsRead) {
		return false, apperrors.ErrForbidden
	}
	return s.prefs.Weekly(ctx, actor.UserID)
}

// SetPreference turns the caller's own weekly digest on or off.
func (s *DigestService) SetPreference(ctx context.Context, actor domain.Actor, on bool) error {
	if !actor.Can(domain.PermAlertsRead) {
		return apperrors.ErrForbidden
	}
	return s.prefs.SetWeekly(ctx, actor.UserID, on)
}

// lastFullWeek is the Monday to Sunday before today, in the portal's zone.
func lastFullWeek(now time.Time, loc *time.Location) (from, to time.Time) {
	y, m, d := now.In(loc).Date()
	today := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	thisMonday := today.AddDate(0, 0, -((int(today.Weekday()) + 6) % 7))
	return thisMonday.AddDate(0, 0, -7), thisMonday.AddDate(0, 0, -1)
}

// SendWeekly queues the digest for everyone who has not turned it off, once
// per person per week (running it again adds nothing), and returns how many
// emails it queued. A person with no sites in scope gets nothing.
func (s *DigestService) SendWeekly(ctx context.Context) (int, error) {
	from, to := lastFullWeek(s.clock.Now(), s.loc)
	week := from.Format("2006-01-02")

	users, err := s.users.List(ctx)
	if err != nil {
		return 0, err
	}
	off, err := s.prefs.OptedOut(ctx)
	if err != nil {
		return 0, err
	}
	queued := 0
	var failed []error
	for _, u := range users {
		if !u.Active || off[u.ID] {
			continue
		}
		// One person's digest failing must not stop everyone else's.
		ok, err := s.digestFor(ctx, u, week, from, to)
		if err != nil {
			failed = append(failed, fmt.Errorf("digest for a user: %w", err))
			continue
		}
		if ok {
			queued++
		}
	}
	return queued, errors.Join(failed...)
}

// digestFor queues one person's digest; false when they have nothing to be
// told about or it was already queued for this week.
func (s *DigestService) digestFor(ctx context.Context, u domain.User, week string, from, to time.Time) (bool, error) {
	actor, err := s.actors.ActorFor(ctx, u)
	if err != nil {
		return false, err
	}
	if !actor.Can(domain.PermSitesRead) {
		return false, nil
	}
	ov, err := s.dashboard.Overview(ctx, actor, Period{From: from, To: to})
	if err != nil {
		return false, err
	}
	if len(ov.Sites) == 0 {
		return false, nil
	}
	var open *ports.IncidentCounts
	if actor.Can(domain.PermIncidentsRead) {
		c, err := s.incidents.Counts(ctx, ports.IncidentFilter{
			AllSites: actor.AllSites, SiteIDs: actor.SiteIDList(), OpenOnly: true, PublishedOnly: actor.Can(domain.PermPublishedRead),
		}, s.clock.Now())
		if err != nil {
			return false, err
		}
		open = &c
	}
	in := digestInput{Overview: ov, Open: open, Customer: actor.Can(domain.PermPublishedRead), BaseURL: s.baseURL, Loc: s.loc}
	if s.registry != nil && actor.Can(domain.PermRegistryRead) {
		// The week in the portal's own zone: Monday 00:00 to the next Monday 00:00.
		start := time.Date(from.Year(), from.Month(), from.Day(), 0, 0, 0, 0, s.loc)
		end := time.Date(to.Year(), to.Month(), to.Day()+1, 0, 0, 0, 0, s.loc)
		list, total, err := s.registry.Outages(ctx, actor, OutageFilterInput{From: start, To: end, Limit: digestOutageLimit})
		if err != nil {
			return false, err
		}
		in.Outages, in.OutageTotal, in.WeekStart, in.WeekEnd = list, total, start, end
	}
	if s.reports != nil && actor.Can(domain.PermReportsReview) {
		f, t := from, to
		_, pending, err := s.reports.List(ctx, ports.ReportFilter{
			AllSites: actor.AllSites, SiteIDs: actor.SiteIDList(), From: &f, To: &t,
			Statuses: []domain.ReportStatus{domain.ReportSubmitted}, Limit: 1,
		})
		if err != nil {
			return false, err
		}
		in.PendingReports = pending
	}
	subject, body := weeklyDigestEmail(in)
	return s.notifier.Enqueue(ctx, domain.Notification{
		Kind: "digest.weekly", Recipient: u.Email, Subject: subject, Body: body,
		DedupeKey: "weekly-digest:" + week + ":" + u.ID,
	})
}

func digestPct(v *float64) string {
	if v == nil {
		return "not available"
	}
	return fmt.Sprintf("%.2f%%", *v)
}

// digestOutageLimit is how many outages the email lists; the rest are counted.
const digestOutageLimit = 10

// digestInput is everything one person's weekly email is written from.
type digestInput struct {
	Overview Overview
	Open     *ports.IncidentCounts
	Customer bool
	BaseURL  string
	Loc      *time.Location
	// Outages are the registry outages that touched the week, newest first,
	// OutageTotal how many there were in all. WeekStart and WeekEnd bound the
	// week in the portal's zone so time inside it can be worked out.
	Outages            []RegistryOutage
	OutageTotal        int
	WeekStart, WeekEnd time.Time
	// PendingReports are the week's daily reports waiting for a second person
	// (Coloplus approvers only; their figures are not in the totals yet).
	PendingReports int
}

// weeklyDigestEmail words the week. Availability is always stated with how
// much of it rests on approved reports and how much is assumed, as everywhere
// else; the outages come from the uptime registry. A customer reads only the
// component of each cause, never fuel, generator or names.
func weeklyDigestEmail(in digestInput) (subject, body string) {
	ov := in.Overview
	from, to := ov.Period.From.Format("2 Jan"), ov.Period.To.Format("2 Jan 2006")
	subject = fmt.Sprintf("Coloplus weekly summary, %s to %s", from, to)

	var b strings.Builder
	fmt.Fprintf(&b, "Your week, %s to %s, for %d sites.\n\n", from, to, len(ov.Sites))
	p := ov.Portfolio
	fmt.Fprintf(&b, "Availability as reported: %s\n", digestPct(p.ReportedAvailability))
	fmt.Fprintf(&b, "Confirmed by reports: %s of the eligible time.\n", digestPct(p.ConfirmedServedShare))
	if p.AssumedMinutes > 0 {
		fmt.Fprintf(&b, "Assumed available because nobody reported: %.1f hours. This is an assumption, not a confirmation.\n", float64(p.AssumedMinutes)/60)
	}
	fmt.Fprintf(&b, "Days without an approved report: %d site-days. Their time is counted as assumed, never confirmed.\n", ov.SiteDaysWithoutReport)
	if p.OutageMinutes > 0 {
		fmt.Fprintf(&b, "Downtime in approved reports: %.1f hours.\n", float64(p.OutageMinutes)/60)
	}
	if in.PendingReports > 0 {
		fmt.Fprintf(&b, "Waiting for approval: %d daily report(s). They are not in the figures above until a second person approves them.\n", in.PendingReports)
	}
	fmt.Fprintf(&b, "Data quality: %s.\n", ov.Quality.Level)

	b.WriteString("\nOutages\n")
	if in.OutageTotal == 0 {
		b.WriteString("No outage was recorded this week.\n")
	} else {
		sites := map[string]string{}
		for _, r := range ov.Sites {
			sites[r.Site.ID] = siteLabel(r.Site)
		}
		fmt.Fprintf(&b, "%d outage(s) were recorded. Each is an incident you can open:\n", in.OutageTotal)
		for _, o := range in.Outages {
			label := sites[o.SiteID]
			if label == "" {
				label = "a site"
			}
			cause := "cause not given"
			if o.Reason != nil && o.Reason.Label != "" {
				cause = o.Reason.Label
			}
			fmt.Fprintf(&b, "  - %s, %s: %s, %s\n", incidentRef(o.Number), label, cause, digestOutageSpan(o, in))
		}
		if more := in.OutageTotal - len(in.Outages); more > 0 {
			fmt.Fprintf(&b, "  ... and %d more\n", more)
		}
		b.WriteString("Outages are listed as they were recorded; the figures above count approved reports only.\n")
	}

	if in.Open != nil {
		b.WriteString("\nIncidents\n")
		if in.Customer {
			fmt.Fprintf(&b, "%d open incident(s) shared with you.\n", in.Open.Open)
		} else {
			fmt.Fprintf(&b, "%d open, %d critical, %d overdue for an update.\n", in.Open.Open, in.Open.Critical, in.Open.Overdue)
		}
	}

	var fuel []string
	for _, r := range ov.Sites {
		if r.Fuel != nil && (r.Fuel.Low || r.Fuel.Empty) {
			fuel = append(fuel, siteLabel(r.Site))
		}
	}
	if len(fuel) > 0 {
		fmt.Fprintf(&b, "\nFuel low or probably empty (%d) (estimates)\n", len(fuel))
		for i, it := range fuel {
			if i == 10 {
				fmt.Fprintf(&b, "  ... and %d more\n", len(fuel)-10)
				break
			}
			fmt.Fprintf(&b, "  - %s\n", it)
		}
	}

	fmt.Fprintf(&b, "\nOpen the app: %s\n\nYou can turn this email off in your notification settings.\n", in.BaseURL)
	return subject, b.String()
}

// digestOutageSpan words how long one outage lasted inside the week and when
// it started; an outage still open says so.
func digestOutageSpan(o RegistryOutage, in digestInput) string {
	start, end := o.StartedAt, in.WeekEnd
	if o.RestoredAt != nil && o.RestoredAt.Before(end) {
		end = *o.RestoredAt
	}
	if start.Before(in.WeekStart) {
		start = in.WeekStart
	}
	mins := int(end.Sub(start).Minutes())
	if mins < 0 {
		mins = 0
	}
	span := fmt.Sprintf("%.1f hours this week, from %s", float64(mins)/60, o.StartedAt.In(in.Loc).Format(timeLayout))
	if o.RestoredAt == nil {
		return span + ", still down"
	}
	return span + ", restored " + o.RestoredAt.In(in.Loc).Format(timeLayout)
}
