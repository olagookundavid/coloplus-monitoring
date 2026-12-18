package services

import (
	"context"
	"fmt"
	"math"
	"strings"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
	"coloplus-backend/internal/ports"
)

// Registry days close themselves (decision 083, amending 077 and 078). From a
// site's registry start date nobody drafts, checks or approves its daily
// report: at 00:10 Lagos time the system builds yesterday's report from the
// registry's entries and approves it, as the system account. A late entry that
// changes a closed day does not alter it silently: the system makes a new
// approved revision that supersedes the old one, in the same transaction as the
// entry, so customers see the latest and staff see both. The second-person
// check sits at entry level (a late entry needs a supervisor, anyone can void a
// wrong one). Days before the start date are typed by hand as before.

// WithRegistry lets the service read the registry and close its days.
func (s *ReportService) WithRegistry(r ports.RegistryRepository, users ports.UserRepository) *ReportService {
	s.registry, s.users = r, users
	return s
}

const registryDayMessage = "this day is closed automatically from the uptime registry; change the registry entries instead"

const (
	// closeCatchUpDays is how many finished days the nightly job looks back over,
	// so a night the job did not run, or a closed month that was reopened, is
	// made up without anyone asking.
	closeCatchUpDays  = 7
	autoCloseComment  = "Closed automatically from the uptime registry."
	maxCloseProblems  = 20
	generatorHoursEps = 0.005
)

// registryStart is the first day the site's reports come from the registry; nil
// when it has none.
func (s *ReportService) registryStart(ctx context.Context, siteID string) (*time.Time, error) {
	if s.registry == nil {
		return nil, nil
	}
	ops, err := s.registry.Operations(ctx, []string{siteID})
	if err != nil {
		return nil, err
	}
	return ops[siteID].RegistryStartedOn, nil
}

// dayFromRegistry reports whether the day is on or after the site's registry
// start date, so its periods are not typed by hand.
func (s *ReportService) dayFromRegistry(ctx context.Context, siteID string, date time.Time) (bool, error) {
	start, err := s.registryStart(ctx, siteID)
	if err != nil || start == nil {
		return false, err
	}
	return dateString(date) >= dateString(*start), nil
}

// registryDay is what the registry says about one day.
type registryDay struct {
	Intervals      []domain.PowerInterval
	GeneratorHours float64
	OutageReason   string
	// Notes say what carried over from the day before and into the next one.
	Notes string
}

// deriveFromRegistry works out the day's intervals, the hours the generator ran,
// the reasons the site was down and what carried over midnight.
func (s *ReportService) deriveFromRegistry(ctx context.Context, site domain.Site, date time.Time) (registryDay, error) {
	if s.registry == nil {
		return registryDay{}, invalid("the uptime registry is not available")
	}
	dayStart, dayEnd := domain.DayBounds(date, s.loc)
	end := dayEnd
	if now := s.clock.Now().Truncate(time.Minute); now.Before(end) {
		end = now
	}
	events, err := s.registry.ActiveEvents(ctx, []string{site.ID}, dayStart)
	if err != nil {
		return registryDay{}, err
	}
	day := registryDay{Intervals: domain.IntervalsFromRegistry(site, events, dayStart, end)}
	if end.After(dayStart) {
		day.GeneratorHours = math.Round(domain.GeneratorMinutes(events, dayStart, end)/60*100) / 100
	}

	var reasons []string
	seen := map[string]bool{}
	for _, sp := range domain.RegistrySpans(events, domain.TrackStatus, dayStart, end) {
		if sp.Value != domain.StatusDown || sp.Event == nil || sp.Event.ReasonCode == "" {
			continue
		}
		key := sp.Event.ReasonCode + "|" + sp.Event.Note
		if seen[key] {
			continue
		}
		seen[key] = true
		text, err := s.reasonLabel(ctx, sp.Event)
		if err != nil {
			return registryDay{}, err
		}
		reasons = append(reasons, text)
	}
	day.OutageReason = truncateRunes(strings.Join(reasons, "; "), 1000)
	if day.Notes, err = s.carryNotes(ctx, events, dayStart, dayEnd, !end.Before(dayEnd)); err != nil {
		return registryDay{}, err
	}
	return day, nil
}

// reasonLabel is the fault an entry gave, with its note.
func (s *ReportService) reasonLabel(ctx context.Context, e *domain.RegistryEvent) (string, error) {
	if e == nil || e.ReasonCode == "" {
		return "", nil
	}
	r, err := s.registry.Reason(ctx, e.ReasonCode)
	if err != nil {
		return "", err
	}
	text := reasonText(r)
	if e.Note != "" {
		text += " (" + e.Note + ")"
	}
	return text, nil
}

// carryNotes words what crossed midnight, plainly: the report is the record of a
// day, and a day that began or ended down says so.
func (s *ReportService) carryNotes(ctx context.Context, events []domain.RegistryEvent, dayStart, dayEnd time.Time, finished bool) (string, error) {
	c := domain.CarryOver(events, dayStart, dayEnd)
	var lines []string
	if c.OpenedDownSince != nil {
		line := fmt.Sprintf("Carried over from %s: the site was already down at 00:00", c.OpenedDownSince.In(s.loc).Format("2 Jan"))
		why, err := s.reasonLabel(ctx, c.OpenedDownEntry)
		if err != nil {
			return "", err
		}
		if why != "" {
			line += " (" + why + ")"
		}
		lines = append(lines, line+".")
	}
	if c.GeneratorOpened {
		lines = append(lines, "The generator was already running at 00:00.")
	}
	if finished {
		next := dayEnd.In(s.loc).Format("2 Jan")
		if c.EndsDown {
			line := "Still down at midnight"
			why, err := s.reasonLabel(ctx, c.EndsDownEntry)
			if err != nil {
				return "", err
			}
			if why != "" {
				line += " (" + why + ")"
			}
			lines = append(lines, line+": carries over to "+next+".")
		}
		if c.GeneratorEnds {
			lines = append(lines, "The generator was still running at midnight; it carries over to "+next+".")
		}
	}
	return strings.Join(lines, "\n"), nil
}

func truncateRunes(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

func outageMinutes(ivs []domain.PowerInterval) int {
	total := 0
	for _, iv := range ivs {
		if iv.State == domain.StateOutage {
			total += int(iv.End.Sub(iv.Start) / time.Minute)
		}
	}
	return total
}

// sameClosedDay reports whether an approved registry report already says what
// the registry says now, so a change that does not alter the day makes no new
// revision.
func sameClosedDay(r domain.DailyReport, d registryDay) bool {
	hours := 0.0
	if r.GeneratorHours != nil {
		hours = *r.GeneratorHours
	}
	return domain.SameIntervals(r.Intervals, d.Intervals) &&
		math.Abs(hours-d.GeneratorHours) < generatorHoursEps &&
		r.OutageReason == d.OutageReason && r.Notes == d.Notes
}

type closeOutcome string

const (
	closeCreated   closeOutcome = "created"
	closeFinalised closeOutcome = "finalised"
	closeRevised   closeOutcome = "revised"
	closeUnchanged closeOutcome = "unchanged"
	closeSkipped   closeOutcome = "skipped"
)

// closeRegistryDay makes sure a finished registry day has an approved report that
// says what the registry says now. With no report it creates one; a leftover
// draft (from before days closed themselves) is rebuilt and closed; an approved
// registry report that differs from the registry is superseded by a new
// revision, with revisionReason saying why. A day typed by hand, a day before the
// site's registry start and a suspended site are left alone. by is the person
// whose change caused a revision, or the system account for the nightly close.
func (s *ReportService) closeRegistryDay(ctx context.Context, siteID string, date time.Time, by, revisionReason string) (closeOutcome, error) {
	outcome := closeSkipped
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		if s.registry == nil {
			return nil
		}
		if err := s.registry.LockSite(ctx, siteID); err != nil {
			return err
		}
		site, err := s.sites.GetByID(ctx, siteID)
		if err != nil {
			return err
		}
		if site.Status == domain.SiteSuspended {
			return nil
		}
		if from, err := s.dayFromRegistry(ctx, siteID, date); err != nil || !from {
			return err
		}
		existing, found, err := s.reports.AnyForDay(ctx, siteID, date)
		if err != nil {
			return err
		}
		if found && existing.Source != domain.SourceRegistry {
			return nil // typed by hand and approved or in hand: the manual flow keeps it
		}
		if err := s.ensureOpen(ctx, date); err != nil {
			return err
		}
		day, err := s.deriveFromRegistry(ctx, site, date)
		if err != nil {
			return err
		}
		if problems := domain.ValidateIntervals(site, date, day.Intervals, s.clock.Now(), s.loc); len(problems) > 0 {
			return invalidProblems(problems)
		}
		now := s.clock.Now()
		hours := day.GeneratorHours
		content := domain.DailyReport{
			Notes: day.Notes, Intervals: day.Intervals, GeneratorHours: &hours, OutageReason: day.OutageReason,
		}
		meta := map[string]any{"site_id": siteID, "date": dateString(date), "outage_minutes": outageMinutes(day.Intervals)}

		switch {
		case !found:
			rev, err := s.reports.NextRevision(ctx, siteID, date)
			if err != nil {
				return err
			}
			created, err := s.reports.Create(ctx, domain.DailyReport{
				SiteID: siteID, Date: date, Revision: rev, Status: domain.ReportDraft, AuthorID: domain.SystemUserID,
				Notes: day.Notes, Intervals: day.Intervals, GeneratorHours: &hours, OutageReason: day.OutageReason,
				Source: domain.SourceRegistry,
			})
			if err != nil {
				return err
			}
			if err := s.reports.CloseAutomatically(ctx, created.ID, now, autoCloseComment, nil); err != nil {
				return err
			}
			outcome = closeCreated
			meta["revision"] = rev
			return s.audit.RecordInTx(ctx, domain.AuditEvent{
				ActorID: by, Action: "report.closed_automatically", EntityType: "daily_report", EntityID: created.ID, Metadata: meta,
			})

		case existing.Status == domain.ReportApproved:
			if sameClosedDay(existing, day) {
				outcome = closeUnchanged
				return nil
			}
			prev, err := s.reports.GetByID(ctx, existing.ID, true)
			if err != nil {
				return err
			}
			rev, err := s.reports.NextRevision(ctx, siteID, date)
			if err != nil {
				return err
			}
			next, err := s.reports.Create(ctx, domain.DailyReport{
				SiteID: siteID, Date: date, Revision: rev, Status: domain.ReportDraft, AuthorID: domain.SystemUserID,
				Notes: day.Notes, Intervals: day.Intervals, GeneratorHours: &hours, OutageReason: day.OutageReason,
				Source: domain.SourceRegistry, SupersedesID: prev.ID, CorrectionReason: revisionReason,
			})
			if err != nil {
				return err
			}
			// The earlier revision steps aside first: only one report per site and
			// day may be approved at a time.
			if err := s.reports.MarkSuperseded(ctx, prev.ID); err != nil {
				return err
			}
			if err := s.reports.CloseAutomatically(ctx, next.ID, now, autoCloseComment, nil); err != nil {
				return err
			}
			outcome = closeRevised
			meta["revision"], meta["supersedes_id"], meta["reason"] = rev, prev.ID, revisionReason
			meta["before"] = summaryMeta(domain.Summarise(site, prev.Date, prev.Intervals, s.loc))
			meta["after"] = summaryMeta(domain.Summarise(site, date, day.Intervals, s.loc))
			return s.audit.RecordInTx(ctx, domain.AuditEvent{
				ActorID: by, Action: "report.revised_automatically", EntityType: "daily_report", EntityID: next.ID, Metadata: meta,
			})

		default:
			// A draft the registry made before days closed themselves, still waiting
			// for a person: rebuilt from the registry as it stands and closed.
			if err := s.reports.CloseAutomatically(ctx, existing.ID, now, autoCloseComment, &content); err != nil {
				return err
			}
			outcome = closeFinalised
			meta["revision"], meta["was"] = existing.Revision, string(existing.Status)
			return s.audit.RecordInTx(ctx, domain.AuditEvent{
				ActorID: by, Action: "report.closed_automatically", EntityType: "daily_report", EntityID: existing.ID, Metadata: meta,
			})
		}
	})
	return outcome, err
}

// CloseSummary is what one run of the nightly close did.
type CloseSummary struct {
	Created, Finalised, Revised, Unchanged, Skipped int
	// Problems name the site-days that could not be closed and why, so the log
	// says what is left; one failure never stops the rest.
	Problems []string
}

func (c *CloseSummary) problem(site domain.Site, date time.Time, err error) {
	c.Skipped++
	if len(c.Problems) < maxCloseProblems {
		c.Problems = append(c.Problems, fmt.Sprintf("%s %s: %v", site.Name, dateString(date), err))
	}
}

func (c *CloseSummary) add(o closeOutcome) {
	switch o {
	case closeCreated:
		c.Created++
	case closeFinalised:
		c.Finalised++
	case closeRevised:
		c.Revised++
	case closeUnchanged:
		c.Unchanged++
	default:
		c.Skipped++
	}
}

// CloseRegistryDays is the nightly job. For every active site on the registry it
// closes yesterday and any of the previous days (up to a week) that have no
// report yet, and it finalises any registry draft left from before days closed
// themselves. It is safe to run twice and to run late.
func (s *ReportService) CloseRegistryDays(ctx context.Context) (CloseSummary, error) {
	return s.closeRegistryDaysFrom(ctx, nil)
}

// CloseRegistryDaysNow runs the nightly close on request, for an administrator,
// for example after a site's registry start date was moved earlier. It does the
// same as the job and is just as safe to repeat.
func (s *ReportService) CloseRegistryDaysNow(ctx context.Context, actor domain.Actor) (CloseSummary, error) {
	if !actor.Can(domain.PermPeriodsManage) {
		return CloseSummary{}, apperrors.ErrForbidden
	}
	return s.CloseRegistryDays(ctx)
}

// CloseRegistryDaysSince closes every day from since through yesterday that has
// no report yet, for every site on the registry -- not just the nightly job's
// usual week of catch-up. For an administrator, after a site's registry start
// date moved back by more than that week (the ordinary catch-up cannot reach
// that far on its own).
func (s *ReportService) CloseRegistryDaysSince(ctx context.Context, actor domain.Actor, since time.Time) (CloseSummary, error) {
	if !actor.Can(domain.PermPeriodsManage) {
		return CloseSummary{}, apperrors.ErrForbidden
	}
	return s.closeRegistryDaysFrom(ctx, &since)
}

// closeRegistryDaysFrom closes every site's finished, unreported registry days
// from since onward (never before that site's own registry start date); since
// nil means the nightly job's own catch-up window.
func (s *ReportService) closeRegistryDaysFrom(ctx context.Context, since *time.Time) (CloseSummary, error) {
	var sum CloseSummary
	if s.registry == nil {
		return sum, nil
	}
	today := s.today()
	yesterday := today.AddDate(0, 0, -1)
	sites, err := listAllActiveSites(ctx, s.sites)
	if err != nil {
		return sum, err
	}
	const batch = 500
	start := map[string]*time.Time{}
	for i := 0; i < len(sites); i += batch {
		end := i + batch
		if end > len(sites) {
			end = len(sites)
		}
		ids := make([]string, 0, end-i)
		for _, site := range sites[i:end] {
			ids = append(ids, site.ID)
		}
		ops, err := s.registry.Operations(ctx, ids)
		if err != nil {
			return sum, err
		}
		for id, o := range ops {
			start[id] = o.RegistryStartedOn
		}
	}
	for _, site := range sites {
		from := start[site.ID]
		if from == nil || dateString(*from) > dateString(yesterday) {
			continue
		}
		first := yesterday.AddDate(0, 0, -(closeCatchUpDays - 1))
		if since != nil && dateString(*since) < dateString(first) {
			first = *since
		}
		if dateString(first) < dateString(*from) {
			first = time.Date(from.Year(), from.Month(), from.Day(), 0, 0, 0, 0, time.UTC)
		}
		for d := first; !d.After(yesterday); d = d.AddDate(0, 0, 1) {
			// Only a day with no report yet is closed here; an approved one is
			// revised when an entry changes it, not by the clock.
			if _, found, err := s.reports.AnyForDay(ctx, site.ID, d); err != nil {
				return sum, err
			} else if found {
				continue
			}
			o, err := s.closeRegistryDay(ctx, site.ID, d, domain.SystemUserID, "")
			if err != nil {
				sum.problem(site, d, err)
				continue
			}
			sum.add(o)
		}
	}

	// Drafts the registry made before days closed themselves, whatever their age.
	left, err := s.reports.OpenRegistryReports(ctx, today)
	if err != nil {
		return sum, err
	}
	for _, r := range left {
		o, err := s.closeRegistryDay(ctx, r.SiteID, r.Date, domain.SystemUserID, "")
		if err != nil {
			if site, serr := s.sites.GetByID(ctx, r.SiteID); serr == nil {
				sum.problem(site, r.Date, err)
			} else {
				sum.Skipped++
			}
			continue
		}
		sum.add(o)
	}
	return sum, nil
}

// ReviseClosedDays is called, inside the transaction of a registry change, with
// the first day the change can touch (a value holds until the next entry, so it
// can reach every later day). Each closed registry day from there up to
// yesterday is checked against the registry and given a new revision when it no
// longer matches; a day it still matches is left alone. A day in a closed month
// is left as it is.
func (s *ReportService) ReviseClosedDays(ctx context.Context, byID, siteID string, from time.Time, reason string) error {
	if s.registry == nil {
		return nil
	}
	y, m, d := from.In(s.loc).Date()
	first := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	yesterday := s.today().AddDate(0, 0, -1)
	if first.After(yesterday) {
		return nil
	}
	approved, err := s.reports.ApprovedBetween(ctx, siteID, first, yesterday)
	if err != nil {
		return err
	}
	for _, r := range approved {
		if r.Source != domain.SourceRegistry {
			continue
		}
		if s.periods != nil {
			if closed, err := s.periods.IsClosed(ctx, r.Date); err != nil {
				return err
			} else if closed {
				continue // that month is closed; the day stays as it was
			}
		}
		if _, err := s.closeRegistryDay(ctx, siteID, r.Date, byID, reason); err != nil {
			return err
		}
	}
	return nil
}
