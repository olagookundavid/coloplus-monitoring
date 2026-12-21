package services

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
	"coloplus-backend/internal/ports"
)

// RegistryService runs the uptime registry (decision 076): the live record of
// whether each site is up or down, its generator and its grid. A DOWN entry
// opens the site's incident and tells the people chosen for that site; the UP
// entry that follows records restoration on it. Entries are never edited, only
// voided, and an entry made more than the backdating window late waits for a
// supervisor.
type RegistryService struct {
	repo      ports.RegistryRepository
	sites     ports.SiteRepository
	users     ports.UserRepository
	incidents *IncidentService
	reports   ports.ReportRepository
	periods   ports.PeriodClosureRepository
	tx        ports.TxManager
	audit     *AuditService
	clock     ports.Clock
	notifier  *NotificationService
	loc       *time.Location
	baseURL   string
	rules     domain.RegistryRules

	// fuel and fuelLowHours let the board show each site's estimated tank level;
	// random draws the simulated voltage. All three are optional.
	fuel         ports.FuelRepository
	fuelLowHours float64
	random       func() float64
	// ampsDivisor turns kW into amps (default 48; DECISIONS 101).
	ampsDivisor float64
	// powerEvery is how often a kW reading is made (default 15 minutes; DECISIONS 102).
	powerEvery time.Duration
	// reportSvc revises a closed day when an entry changes it (DECISIONS 083).
	reportSvc *ReportService
	// roles lets an alert go to whole roles and checks the roles named.
	roles ports.RoleRepository
}

// WithRoles lets an alert rule name roles, and finds the people in them.
func (s *RegistryService) WithRoles(r ports.RoleRepository) *RegistryService {
	s.roles = r
	return s
}

// WithReportService lets a change to the registry revise the closed days it
// touches, in the same transaction as the change.
func (s *RegistryService) WithReportService(r *ReportService) *RegistryService {
	s.reportSvc = r
	return s
}

// WithFuel lets the board show each site's estimated fuel to people who may see it.
func (s *RegistryService) WithFuel(fuel ports.FuelRepository, lowHours float64) *RegistryService {
	s.fuel, s.fuelLowHours = fuel, lowHours
	return s
}

// WithRandom replaces the source of the simulated voltage readings (a test uses
// a fixed one); the default is math/rand.
func (s *RegistryService) WithRandom(f func() float64) *RegistryService {
	s.random = f
	return s
}

func NewRegistryService(
	repo ports.RegistryRepository, sites ports.SiteRepository, users ports.UserRepository, incidents *IncidentService,
	reports ports.ReportRepository, periods ports.PeriodClosureRepository, tx ports.TxManager, audit *AuditService,
	clock ports.Clock, notifier *NotificationService, loc *time.Location, baseURL string, rules domain.RegistryRules,
) *RegistryService {
	return &RegistryService{
		repo: repo, sites: sites, users: users, incidents: incidents, reports: reports, periods: periods, tx: tx,
		audit: audit, clock: clock, notifier: notifier, loc: loc, baseURL: strings.TrimRight(baseURL, "/"), rules: rules,
	}
}

// Rules returns the limits entries are held to, for the form to show.
func (s *RegistryService) Rules() domain.RegistryRules { return s.rules }

const (
	maxRegistryNote  = 1000
	registryLookback = 400 * 24 * time.Hour
)

// isStaff is anyone who is not a customer: they see the generator, the grid and
// the people behind each entry.
func isStaff(actor domain.Actor) bool { return !actor.Can(domain.PermPublishedRead) }

// Reasons lists the faults a site can be marked down for.
func (s *RegistryService) Reasons(ctx context.Context, actor domain.Actor) ([]domain.DowntimeReason, error) {
	if !actor.Can(domain.PermRegistryRead) {
		return nil, apperrors.ErrForbidden
	}
	return s.repo.Reasons(ctx, true)
}

// ReasonIndex returns every downtime reason, retired ones included, by code, so
// an old entry still shows the words it was made with.
func (s *RegistryService) ReasonIndex(ctx context.Context, actor domain.Actor) (map[string]domain.DowntimeReason, error) {
	if !actor.Can(domain.PermRegistryRead) {
		return nil, apperrors.ErrForbidden
	}
	return s.reasonMap(ctx)
}

// RecordInput is one change entered by a person.
type RecordInput struct {
	Track domain.RegistryTrack
	Value string
	// OccurredAt is when it happened; now when left out.
	OccurredAt *time.Time
	ReasonCode string
	Note       string
	// GeneratorRunning, sent with a DOWN entry, records whether the generator is
	// still running, so a rectifier fault with the generator burning fuel is kept.
	GeneratorRunning *bool
	ClientKey        string
}

// RecordResult is what one change did.
type RecordResult struct {
	Event domain.RegistryEvent
	// Generator is the generator entry made with a DOWN entry, when it differed.
	Generator *domain.RegistryEvent
	// Incident is the incident a DOWN entry opened or an UP entry restored.
	IncidentID string
	// Pending is set when the entry waits for a supervisor.
	Pending bool
	// Repeated is set when the same request had already been recorded.
	Repeated bool
	// confirmedAfter is how long a pending confirmation waited before this DOWN
	// confirmed it; the alert says so. Zero for any other entry.
	confirmedAfter time.Duration
}

// Record adds an entry to a site's record.
func (s *RegistryService) Record(ctx context.Context, actor domain.Actor, siteID string, in RecordInput) (RecordResult, error) {
	if !actor.Can(domain.PermRegistryRecord) {
		return RecordResult{}, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return RecordResult{}, apperrors.ErrNotFound
	}
	if !in.Track.ValidValue(in.Value) {
		return RecordResult{}, invalid("choose a valid change for the %s", in.Track)
	}
	note := strings.TrimSpace(in.Note)
	if len([]rune(note)) > maxRegistryNote {
		return RecordResult{}, invalid("the note can be at most %d characters", maxRegistryNote)
	}
	now := s.clock.Now()
	occurred := now
	if in.OccurredAt != nil {
		occurred = *in.OccurredAt
	}
	switch {
	case occurred.After(now.Add(time.Minute)):
		return RecordResult{}, invalid("the time cannot be in the future")
	case occurred.After(now):
		occurred = now
	case now.Sub(occurred) > registryLookback:
		return RecordResult{}, invalid("that time is too far back to enter here")
	}
	if closed, err := s.periods.IsClosed(ctx, occurred); err != nil {
		return RecordResult{}, err
	} else if closed {
		return RecordResult{}, conflict("that month is closed; an administrator has to reopen it first")
	}

	var reason domain.DowntimeReason
	isDown := in.Track == domain.TrackStatus && in.Value == domain.StatusDown
	if isDown {
		if in.ReasonCode == "" {
			return RecordResult{}, invalid("say why the site is down: choose the component and the fault")
		}
		var err error
		if reason, err = s.repo.Reason(ctx, in.ReasonCode); err != nil || !reason.Active {
			return RecordResult{}, invalid("choose one of the listed faults")
		}
		if reason.NeedsNote && note == "" {
			return RecordResult{}, invalid("describe what happened")
		}
	} else if in.ReasonCode != "" {
		return RecordResult{}, invalid("only a DOWN entry carries a reason")
	}

	if in.ClientKey != "" {
		if prior, found, err := s.repo.FindByClientKey(ctx, actor.UserID, in.ClientKey); err != nil {
			return RecordResult{}, err
		} else if found {
			return RecordResult{Event: prior, IncidentID: prior.IncidentID, Pending: prior.State == domain.EventPending, Repeated: true}, nil
		}
	}

	var out RecordResult
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		if err := s.repo.LockSite(ctx, siteID); err != nil {
			return err
		}
		site, err := s.sites.GetByID(ctx, siteID)
		if err != nil {
			return err
		}
		if site.Status != domain.SiteActive {
			return invalid("this site is not in service")
		}
		events, err := s.repo.ActiveEvents(ctx, []string{siteID}, occurred)
		if err != nil {
			return err
		}
		if msg := domain.ConflictWith(events, in.Track, in.Value, occurred, s.loc); msg != "" {
			return conflict("%s", msg)
		}

		state := domain.EventActive
		if s.rules.IsLate(occurred, now) && !actor.Can(domain.PermRegistryApprove) {
			state = domain.EventPending
		}
		ev, err := s.repo.Insert(ctx, domain.RegistryEvent{
			SiteID: siteID, Track: in.Track, Value: in.Value, OccurredAt: occurred, EnteredAt: now, EnteredBy: actor.UserID,
			ReasonCode: in.ReasonCode, Note: note, State: state, ClientKey: in.ClientKey,
		})
		if err != nil {
			return err
		}
		out = RecordResult{Event: ev, Pending: state == domain.EventPending}

		if state == domain.EventActive {
			if err := s.repo.StartRegistry(ctx, siteID, localDay(occurred, s.loc)); err != nil {
				return err
			}
			if err := s.afterActive(ctx, actor.UserID, site, &out, in.GeneratorRunning, reason); err != nil {
				return err
			}
			if err := s.reconcileIncidents(ctx, actor.UserID, siteID); err != nil {
				return err
			}
			if err := s.reviseClosed(ctx, actor.UserID, ev, "A registry entry was added after the day closed: "+s.entryWords(ev)); err != nil {
				return err
			}
		}
		if err := s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "registry.recorded", EntityType: "registry_entry", EntityID: ev.ID,
			Metadata: map[string]any{
				"site_id": siteID, "track": string(in.Track), "value": in.Value, "state": string(state),
				"occurred_at": occurred.UTC().Format(time.RFC3339), "reason": in.ReasonCode, "incident_id": out.IncidentID,
			},
		}); err != nil {
			return err
		}
		if state == domain.EventPending {
			s.notifyApprovers(ctx, site, ev, actor.UserID)
		}
		return nil
	})
	// Two copies of the same request at the same moment: the second one meets the
	// first one's entry and must answer with it, not with a conflict.
	if err != nil && in.ClientKey != "" && errors.Is(err, apperrors.ErrConflict) {
		if prior, found, ferr := s.repo.FindByClientKey(ctx, actor.UserID, in.ClientKey); ferr == nil && found {
			return RecordResult{Event: prior, IncidentID: prior.IncidentID, Pending: prior.State == domain.EventPending, Repeated: true}, nil
		}
	}
	return out, err
}

// afterActive does what an entry that counts sets in motion: a DOWN opens the
// incident and tells the site's people; an UP records restoration and tells them
// the site is back. It runs inside the entry's transaction, so a recorded outage
// always has its incident and its email queued.
func (s *RegistryService) afterActive(ctx context.Context, byID string, site domain.Site, out *RecordResult, genRunning *bool, reason domain.DowntimeReason) error {
	ev := out.Event
	if ev.Track != domain.TrackStatus {
		return nil
	}
	switch ev.Value {
	case domain.StatusDown:
		if genRunning != nil {
			if err := s.recordGeneratorWith(ctx, byID, ev, *genRunning, out); err != nil {
				return err
			}
		}
		inc, reason, err := s.openOutageIncident(ctx, byID, site, ev, reason)
		if err != nil {
			return err
		}
		out.Event.IncidentID, out.IncidentID = inc.ID, inc.ID
		downBody := func(note string) string {
			return fmt.Sprintf("%s was marked DOWN at %s.\n%s\nWhy: %s%s\nIncident: %s\n\nOpen the site: %s\n",
				siteLabel(site), ev.OccurredAt.In(s.loc).Format("2 Jan 2006 15:04"), confirmedLine(out.confirmedAfter), reasonText(reason), noteLine(note),
				fmt.Sprintf("INC-%06d", inc.Number), s.baseURL+"/sites/"+site.ID)
		}
		// The note is Coloplus's own account of the fault; a customer is sent the reason.
		return s.tell(ctx, site, domain.AlertSiteDown, ev, "Site down: "+siteLabel(site), downBody(ev.Note), downBody(""))
	case domain.StatusUp:
		incID, err := s.repo.OpenIncidentFor(ctx, site.ID)
		if err != nil {
			return err
		}
		if incID == "" {
			// An UP that clears a pending confirmation ends nothing that was told as
			// an outage, so nobody is told the site is back.
			if cleared, err := s.clearsPendingConfirmation(ctx, ev); err != nil || cleared {
				return err
			}
			return s.tellUp(ctx, site, ev, 0)
		}
		if err := s.incidents.RestoreFromRegistry(ctx, byID, incID, ev.OccurredAt); err != nil {
			return err
		}
		if err := s.repo.SetIncident(ctx, ev.ID, incID); err != nil {
			return err
		}
		out.Event.IncidentID, out.IncidentID = incID, incID
		return s.tellUp(ctx, site, ev, 0)
	}
	return nil
}

// openOutageIncident opens the incident a DOWN entry stands for and links the
// entry to it. It sends nothing: the caller decides who is told.
func (s *RegistryService) openOutageIncident(ctx context.Context, byID string, site domain.Site, ev domain.RegistryEvent, reason domain.DowntimeReason) (domain.Incident, domain.DowntimeReason, error) {
	if reason.Code == "" {
		var err error
		if reason, err = s.repo.Reason(ctx, ev.ReasonCode); err != nil {
			return domain.Incident{}, reason, err
		}
	}
	detected := ev.EnteredAt
	if detected.Before(ev.OccurredAt) {
		detected = ev.OccurredAt
	}
	inc, err := s.incidents.OpenFromRegistry(ctx, byID, IncidentInput{
		SiteID: site.ID, Category: reason.IncidentCategory, Severity: domain.SeverityMajor, Impact: domain.ImpactOutage,
		Title:       incidentTitle(site.Name, reason.Label),
		Description: ev.Note, StartedAt: ev.OccurredAt, DetectedAt: &detected,
	})
	if err != nil {
		return domain.Incident{}, reason, err
	}
	return inc, reason, s.repo.SetIncident(ctx, ev.ID, inc.ID)
}

// tellUp mentions how long the site was down, from the entries.
func (s *RegistryService) tellUp(ctx context.Context, site domain.Site, ev domain.RegistryEvent, _ int) error {
	events, err := s.repo.ActiveEvents(ctx, []string{site.ID}, ev.OccurredAt.Add(-registryLookback))
	if err != nil {
		return err
	}
	since := domain.StateAt(events, domain.TrackStatus, ev.OccurredAt.Add(-time.Second))
	body := fmt.Sprintf("%s is UP again since %s.\n", siteLabel(site), ev.OccurredAt.In(s.loc).Format("2 Jan 2006 15:04"))
	if since.Value == domain.StatusDown && !since.Since.IsZero() {
		body += fmt.Sprintf("\nIt was down for %s.\n", durationWords(ev.OccurredAt.Sub(since.Since)))
	}
	body += "\nOpen the site: " + s.baseURL + "/sites/" + site.ID + "\n"
	return s.tell(ctx, site, domain.AlertSiteUp, ev, "Site back up: "+siteLabel(site), body, body)
}

// recordGeneratorWith adds a generator entry beside a DOWN entry when the
// generator's state differs from what is already on record at that moment.
func (s *RegistryService) recordGeneratorWith(ctx context.Context, byID string, down domain.RegistryEvent, running bool, out *RecordResult) error {
	want := domain.GeneratorStopped
	if running {
		want = domain.GeneratorRunning
	}
	events, err := s.repo.ActiveEvents(ctx, []string{down.SiteID}, down.OccurredAt)
	if err != nil {
		return err
	}
	if domain.ConflictWith(events, domain.TrackGenerator, want, down.OccurredAt, s.loc) != "" {
		return nil
	}
	g, err := s.repo.Insert(ctx, domain.RegistryEvent{
		SiteID: down.SiteID, Track: domain.TrackGenerator, Value: want, OccurredAt: down.OccurredAt, EnteredAt: down.EnteredAt,
		EnteredBy: byID, State: domain.EventActive,
	})
	if err != nil {
		return err
	}
	out.Generator = &g
	return nil
}

func capital(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

func reasonText(r domain.DowntimeReason) string {
	if r.Subgroup != "" {
		return fmt.Sprintf("%s, %s: %s", capital(r.Component), strings.ToLower(r.Subgroup), r.Label)
	}
	return fmt.Sprintf("%s: %s", capital(r.Component), r.Label)
}

func noteLine(note string) string {
	if note == "" {
		return ""
	}
	return "\nNote: " + note
}

func durationWords(d time.Duration) string {
	m := int(d / time.Minute)
	switch {
	case m < 1:
		return "less than a minute"
	case m < 60:
		return fmt.Sprintf("%d min", m)
	}
	return fmt.Sprintf("%d h %d min", m/60, m%60)
}

func localDay(t time.Time, loc *time.Location) time.Time {
	y, m, d := t.In(loc).Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}

// tell queues the alert for the people chosen for the site and kind. A customer
// is sent customerBody, which leaves out Coloplus's own notes.
func (s *RegistryService) tell(ctx context.Context, site domain.Site, kind domain.AlertKind, ev domain.RegistryEvent, subject, staffBody, customerBody string) error {
	to, err := s.Recipients(ctx, site.ID, kind)
	if err != nil {
		return err
	}
	var staff, customers []domain.User
	limited := map[domain.Role]bool{}
	for _, u := range to {
		isCustomer, known := limited[u.Role]
		if !known {
			perms, err := s.users.PermissionsForRole(ctx, u.Role)
			if err != nil {
				return err
			}
			for _, p := range perms {
				if p == domain.PermPublishedRead {
					isCustomer = true
				}
			}
			limited[u.Role] = isCustomer
		}
		if isCustomer {
			customers = append(customers, u)
		} else {
			staff = append(staff, u)
		}
	}
	key := "registry:" + string(kind) + ":" + ev.ID
	if len(staff) > 0 {
		if _, err := s.notifier.EnqueueFor(ctx, staff, "registry."+string(kind), key, subject, staffBody); err != nil {
			return err
		}
	}
	if len(customers) > 0 {
		if _, err := s.notifier.EnqueueFor(ctx, customers, "registry."+string(kind), key+":customer", subject, customerBody); err != nil {
			return err
		}
	}
	return nil
}

func (s *RegistryService) notifyApprovers(ctx context.Context, site domain.Site, ev domain.RegistryEvent, enteredBy string) {
	approvers, err := s.users.UsersWithPermission(ctx, domain.PermRegistryApprove, site.ID)
	if err != nil {
		return
	}
	var to []domain.User
	for _, u := range approvers {
		if u.ID != enteredBy {
			to = append(to, u)
		}
	}
	body := fmt.Sprintf("A late entry for %s is waiting for you: %s %s, entered %s after it happened.\n\nOpen the site: %s\n",
		siteLabel(site), ev.Track, entryValueWords(ev.Value), durationWords(ev.EnteredAt.Sub(ev.OccurredAt)), s.baseURL+"/sites/"+site.ID)
	_, _ = s.notifier.EnqueueFor(ctx, to, "registry.pending", "registry-pending:"+ev.ID, "Late registry entry to approve: "+siteLabel(site), body)
}

// reviseClosed gives the closed days an entry reaches a new revision when the
// entry changes them. An entry reaches its own day and every later one, because
// a value holds until the next entry.
func (s *RegistryService) reviseClosed(ctx context.Context, byID string, ev domain.RegistryEvent, why string) error {
	if s.reportSvc == nil {
		return nil
	}
	return s.reportSvc.ReviseClosedDays(ctx, byID, ev.SiteID, ev.OccurredAt, why)
}

// entryWords says an entry in a few plain words for a revision's reason.
func (s *RegistryService) entryWords(ev domain.RegistryEvent) string {
	return fmt.Sprintf("%s %s at %s", ev.Track, entryValueWords(ev.Value), ev.OccurredAt.In(s.loc).Format("2 Jan 15:04"))
}

// Void takes an entry out of the record, with a reason. The person who made it
// may void it, unless it is older than the backdating window; anyone with
// approval rights may void any. Nothing is deleted.
func (s *RegistryService) Void(ctx context.Context, actor domain.Actor, id, reason string) (domain.RegistryEvent, error) {
	if !actor.Can(domain.PermRegistryRecord) {
		return domain.RegistryEvent{}, apperrors.ErrForbidden
	}
	reason = strings.TrimSpace(reason)
	if len([]rune(reason)) < 5 {
		return domain.RegistryEvent{}, invalid("say why the entry is being voided")
	}
	var out domain.RegistryEvent
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		ev, err := s.repo.GetEvent(ctx, id, true)
		if err != nil {
			return err
		}
		if !actor.CanAccessSite(ev.SiteID) {
			return apperrors.ErrNotFound
		}
		now := s.clock.Now()
		if !actor.Can(domain.PermRegistryApprove) {
			if ev.EnteredBy != actor.UserID {
				return fmt.Errorf("%w: only the person who made an entry, or a supervisor, can void it", apperrors.ErrForbidden)
			}
			if s.rules.IsLate(ev.OccurredAt, now) {
				return fmt.Errorf("%w: this entry is older than %d hours; ask a supervisor to void it", apperrors.ErrForbidden, int(s.rules.BackdateWindow/time.Hour))
			}
		}
		if closed, err := s.periods.IsClosed(ctx, ev.OccurredAt); err != nil {
			return err
		} else if closed {
			return conflict("that month is closed; an administrator has to reopen it first")
		}
		if ev.State != domain.EventActive && ev.State != domain.EventPending {
			return conflict("this entry is already %s", ev.State)
		}
		if err := s.repo.LockSite(ctx, ev.SiteID); err != nil {
			return err
		}
		if ev.State == domain.EventPending {
			// A pending entry never counted; declining it is a rejection.
			if _, err := s.repo.Decide(ctx, id, domain.EventRejected, actor.UserID, reason, now); err != nil {
				return err
			}
		} else if ok, err := s.repo.Void(ctx, id, actor.UserID, reason, now); err != nil {
			return err
		} else if !ok {
			return conflict("this entry was already changed")
		}
		// The other half of a past outage goes with it, so no lone DOWN or UP is left.
		reviseFrom := ev
		if partner, paired, err := s.repo.PairedEvent(ctx, ev); err != nil {
			return err
		} else if paired {
			switch partner.State {
			case domain.EventPending:
				if _, err := s.repo.Decide(ctx, partner.ID, domain.EventRejected, actor.UserID, reason, now); err != nil {
					return err
				}
			case domain.EventActive:
				if _, err := s.repo.Void(ctx, partner.ID, actor.UserID, reason, now); err != nil {
					return err
				}
				if partner.OccurredAt.Before(reviseFrom.OccurredAt) {
					reviseFrom.OccurredAt = partner.OccurredAt // revise the closed days from the earlier half
				}
			}
		}
		if ev.IncidentID != "" && ev.State == domain.EventActive {
			when := ev.OccurredAt.In(s.loc).Format("2 Jan 15:04")
			note := fmt.Sprintf("The DOWN entry for %s that opened this incident was voided: %s. If the outage did not happen, record restoration and close the incident as entered in error; if it was entered again with another reason, that entry has its own incident.", when, reason)
			if ev.Value == domain.StatusUp {
				note = fmt.Sprintf("The UP entry for %s that recorded restoration on this incident was voided: %s. The restoration time here may now be wrong; check it against the registry and correct it if needed.", when, reason)
			}
			if err := s.incidents.NoteFromRegistry(ctx, actor.UserID, ev.IncidentID, note); err != nil {
				return err
			}
		}
		if ev.Track == domain.TrackStatus && ev.State == domain.EventActive {
			if err := s.reconcileIncidents(ctx, actor.UserID, ev.SiteID); err != nil {
				return err
			}
		}
		if ev.State == domain.EventActive {
			if err := s.reviseClosed(ctx, actor.UserID, reviseFrom, fmt.Sprintf("A registry entry was voided: %s (%s)", s.entryWords(ev), reason)); err != nil {
				return err
			}
		}
		out, err = s.repo.GetEvent(ctx, id, false)
		if err != nil {
			return err
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "registry.voided", EntityType: "registry_entry", EntityID: id,
			Metadata: map[string]any{"site_id": ev.SiteID, "track": string(ev.Track), "value": ev.Value, "reason": reason},
		})
	})
	return out, err
}

// Approve lets a late entry count. Never the person who made it.
func (s *RegistryService) Approve(ctx context.Context, actor domain.Actor, id, note string) (RecordResult, error) {
	if !actor.Can(domain.PermRegistryApprove) {
		return RecordResult{}, apperrors.ErrForbidden
	}
	var out RecordResult
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		ev, err := s.repo.GetEvent(ctx, id, true)
		if err != nil {
			return err
		}
		if !actor.CanAccessSite(ev.SiteID) {
			return apperrors.ErrNotFound
		}
		if ev.State != domain.EventPending {
			return conflict("this entry is not waiting for approval")
		}
		if ev.EnteredBy == actor.UserID {
			return fmt.Errorf("%w: a late entry has to be approved by someone other than the person who made it", apperrors.ErrForbidden)
		}
		if closed, err := s.periods.IsClosed(ctx, ev.OccurredAt); err != nil {
			return err
		} else if closed {
			return conflict("that month is closed; an administrator has to reopen it first")
		}
		if err := s.repo.LockSite(ctx, ev.SiteID); err != nil {
			return err
		}
		// Half of a past outage: both halves are approved together (DECISIONS 093).
		if partner, paired, err := s.repo.PairedEvent(ctx, ev); err != nil {
			return err
		} else if paired {
			if closed, err := s.periods.IsClosed(ctx, partner.OccurredAt); err != nil {
				return err
			} else if closed {
				return conflict("that month is closed; an administrator has to reopen it first")
			}
			out, err = s.approvePastOutage(ctx, actor, ev, partner, note)
			return err
		}
		site, err := s.sites.GetByID(ctx, ev.SiteID)
		if err != nil {
			return err
		}
		events, err := s.repo.ActiveEvents(ctx, []string{ev.SiteID}, ev.OccurredAt)
		if err != nil {
			return err
		}
		if msg := domain.ConflictWith(events, ev.Track, ev.Value, ev.OccurredAt, s.loc); msg != "" {
			return conflict("this entry no longer fits the record: %s; reject it instead", msg)
		}
		now := s.clock.Now()
		if ok, err := s.repo.Decide(ctx, id, domain.EventActive, actor.UserID, strings.TrimSpace(note), now); err != nil {
			return err
		} else if !ok {
			return conflict("this entry was already decided")
		}
		ev.State, ev.DecidedBy = domain.EventActive, actor.UserID
		out = RecordResult{Event: ev}
		if err := s.repo.StartRegistry(ctx, ev.SiteID, localDay(ev.OccurredAt, s.loc)); err != nil {
			return err
		}
		if err := s.afterActive(ctx, ev.EnteredBy, site, &out, nil, domain.DowntimeReason{}); err != nil {
			return err
		}
		if err := s.reconcileIncidents(ctx, ev.EnteredBy, ev.SiteID); err != nil {
			return err
		}
		if err := s.reviseClosed(ctx, actor.UserID, ev, "A late registry entry was approved: "+s.entryWords(ev)); err != nil {
			return err
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "registry.approved", EntityType: "registry_entry", EntityID: id,
			Metadata: map[string]any{"site_id": ev.SiteID, "entered_by": ev.EnteredBy, "incident_id": out.IncidentID},
		})
	})
	return out, err
}

// Reject turns a late entry down; the reason is required.
func (s *RegistryService) Reject(ctx context.Context, actor domain.Actor, id, note string) (domain.RegistryEvent, error) {
	if !actor.Can(domain.PermRegistryApprove) {
		return domain.RegistryEvent{}, apperrors.ErrForbidden
	}
	note = strings.TrimSpace(note)
	if len([]rune(note)) < 5 {
		return domain.RegistryEvent{}, invalid("say why the entry is being rejected")
	}
	var out domain.RegistryEvent
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		ev, err := s.repo.GetEvent(ctx, id, true)
		if err != nil {
			return err
		}
		if !actor.CanAccessSite(ev.SiteID) {
			return apperrors.ErrNotFound
		}
		if ev.State != domain.EventPending {
			return conflict("this entry is not waiting for approval")
		}
		if ev.EnteredBy == actor.UserID {
			return fmt.Errorf("%w: a late entry has to be decided by someone other than the person who made it", apperrors.ErrForbidden)
		}
		if ok, err := s.repo.Decide(ctx, id, domain.EventRejected, actor.UserID, note, s.clock.Now()); err != nil {
			return err
		} else if !ok {
			return conflict("this entry was already decided")
		}
		// The other half of a past outage goes with it.
		if partner, paired, err := s.repo.PairedEvent(ctx, ev); err != nil {
			return err
		} else if paired && partner.State == domain.EventPending {
			if _, err := s.repo.Decide(ctx, partner.ID, domain.EventRejected, actor.UserID, note, s.clock.Now()); err != nil {
				return err
			}
		}
		out, err = s.repo.GetEvent(ctx, id, false)
		if err != nil {
			return err
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "registry.rejected", EntityType: "registry_entry", EntityID: id,
			Metadata: map[string]any{"site_id": ev.SiteID, "entered_by": ev.EnteredBy, "reason": note},
		})
	})
	return out, err
}

// Recipients resolves who is told about one kind of alert at a site.
func (s *RegistryService) Recipients(ctx context.Context, siteID string, kind domain.AlertKind) ([]domain.User, error) {
	rule, found, err := s.repo.AlertRule(ctx, siteID, kind)
	if err != nil {
		return nil, err
	}
	mode := domain.DefaultAlertMode(kind)
	if found {
		mode = rule.Mode
	}
	switch mode {
	case domain.AlertRoles:
		if s.roles == nil || len(rule.RoleIDs) == 0 {
			return nil, nil
		}
		return s.roles.UsersInRoles(ctx, rule.RoleIDs, siteID)
	case domain.AlertSelected:
		operators, err := s.operators(ctx, siteID)
		if err != nil {
			return nil, err
		}
		chosen := map[string]bool{}
		for _, id := range rule.UserIDs {
			chosen[id] = true
		}
		var out []domain.User
		for _, u := range operators {
			if chosen[u.ID] {
				out = append(out, u)
			}
		}
		return out, nil
	default:
		supervisors, err := s.users.UsersWithPermission(ctx, domain.PermReportsReview, siteID)
		if err != nil {
			return nil, err
		}
		if mode == domain.AlertSupervisors {
			return supervisors, nil
		}
		reporters, err := s.users.UsersWithPermission(ctx, domain.PermReportsCreate, siteID)
		if err != nil {
			return nil, err
		}
		for _, u := range reporters {
			supervisors = appendUnique(supervisors, u)
		}
		return supervisors, nil
	}
}

// operators are the people who can see a site on the registry, the customer's
// included: anyone who may be picked by name for an alert there.
func (s *RegistryService) operators(ctx context.Context, siteID string) ([]domain.User, error) {
	return s.users.UsersWithPermission(ctx, domain.PermRegistryRead, siteID)
}

// AlertRuleView is a rule with the people it resolves to.
type AlertRuleView struct {
	Rule     domain.AlertRule
	Resolved []domain.User
	// Candidates are the people who can see this site and can be picked by name.
	Candidates []domain.User
	// IsDefault is set when nobody has configured this site and kind.
	IsDefault bool
	// RoleChoices are the roles that can be chosen for mode roles.
	RoleChoices []domain.RoleInfo
}

func (s *RegistryService) roleChoices(ctx context.Context) []domain.RoleInfo {
	if s.roles == nil {
		return nil
	}
	list, err := s.roles.Roles(ctx)
	if err != nil {
		return nil
	}
	for i := range list {
		list[i].Permissions = nil
	}
	return list
}

func (s *RegistryService) canConfigureAlerts(actor domain.Actor, siteID string) error {
	if !actor.Can(domain.PermAlertsConfigure) {
		return apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return apperrors.ErrNotFound
	}
	return nil
}

// AlertRule reads who is told about one kind of alert at a site.
func (s *RegistryService) AlertRule(ctx context.Context, actor domain.Actor, siteID string, kind domain.AlertKind) (AlertRuleView, error) {
	if err := s.canConfigureAlerts(actor, siteID); err != nil {
		return AlertRuleView{}, err
	}
	if !domain.ValidAlertKind(kind) {
		return AlertRuleView{}, invalid("choose site_down, site_up or fuel_low")
	}
	rule, found, err := s.repo.AlertRule(ctx, siteID, kind)
	if err != nil {
		return AlertRuleView{}, err
	}
	if !found {
		rule = domain.AlertRule{SiteID: siteID, Kind: kind, Mode: domain.DefaultAlertMode(kind)}
	}
	resolved, err := s.Recipients(ctx, siteID, kind)
	if err != nil {
		return AlertRuleView{}, err
	}
	candidates, err := s.operators(ctx, siteID)
	return AlertRuleView{Rule: rule, Resolved: resolved, Candidates: candidates, IsDefault: !found, RoleChoices: s.roleChoices(ctx)}, err
}

// SaveAlertRule sets who is told about one kind of alert at a site.
func (s *RegistryService) SaveAlertRule(ctx context.Context, actor domain.Actor, siteID string, rule domain.AlertRule) (AlertRuleView, error) {
	if err := s.canConfigureAlerts(actor, siteID); err != nil {
		return AlertRuleView{}, err
	}
	if !domain.ValidAlertKind(rule.Kind) {
		return AlertRuleView{}, invalid("choose site_down, site_up or fuel_low")
	}
	if !domain.ValidAlertMode(rule.Mode) {
		return AlertRuleView{}, invalid("choose supervisors, supervisors_and_reporters, selected or roles")
	}
	rule.SiteID = siteID
	rule.UserIDs = unique(rule.UserIDs)
	rule.RoleIDs = unique(rule.RoleIDs)
	switch rule.Mode {
	case domain.AlertRoles:
		if len(rule.RoleIDs) == 0 {
			return AlertRuleView{}, invalid("choose at least one role")
		}
		if s.roles == nil {
			return AlertRuleView{}, invalid("roles cannot be chosen here")
		}
		ok, err := s.roles.RolesExist(ctx, rule.RoleIDs)
		if err != nil {
			return AlertRuleView{}, err
		}
		if !ok {
			return AlertRuleView{}, invalid("one of the roles chosen does not exist")
		}
		rule.UserIDs = nil
	case domain.AlertSelected:
		rule.RoleIDs = nil
		if len(rule.UserIDs) == 0 {
			return AlertRuleView{}, invalid("choose at least one person")
		}
		operators, err := s.operators(ctx, siteID)
		if err != nil {
			return AlertRuleView{}, err
		}
		ok := map[string]bool{}
		for _, u := range operators {
			ok[u.ID] = true
		}
		for _, id := range rule.UserIDs {
			if !ok[id] {
				return AlertRuleView{}, invalid("everyone chosen has to be someone who can see this site")
			}
		}
	default:
		rule.UserIDs, rule.RoleIDs = nil, nil
	}
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		if err := s.repo.SaveAlertRule(ctx, rule, actor.UserID, s.clock.Now()); err != nil {
			return err
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "alerts.configured", EntityType: "site", EntityID: siteID,
			Metadata: map[string]any{"kind": string(rule.Kind), "mode": string(rule.Mode), "people": len(rule.UserIDs), "roles": rule.RoleIDs},
		})
	})
	if err != nil {
		return AlertRuleView{}, err
	}
	resolved, err := s.Recipients(ctx, siteID, rule.Kind)
	if err != nil {
		return AlertRuleView{}, err
	}
	candidates, err := s.operators(ctx, siteID)
	return AlertRuleView{Rule: rule, Resolved: resolved, Candidates: candidates, RoleChoices: s.roleChoices(ctx)}, err
}

// OperationsView is a site's operating values.
type OperationsView struct {
	SiteID              string
	ConsumptionLPH      *float64
	TankCapacityLitres  *float64
	FuelThresholdLitres *float64
	VoltageMin          *float64
	VoltageMax          *float64
	RegistryStartedOn   *time.Time
}

// Operations reads a site's operating values.
func (s *RegistryService) Operations(ctx context.Context, actor domain.Actor, siteID string) (OperationsView, error) {
	if !actor.Can(domain.PermSitesConfigure) && !actor.Can(domain.PermRegistryRecord) {
		return OperationsView{}, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return OperationsView{}, apperrors.ErrNotFound
	}
	site, err := s.sites.GetByID(ctx, siteID)
	if err != nil {
		return OperationsView{}, err
	}
	ops, err := s.repo.Operations(ctx, []string{siteID})
	if err != nil {
		return OperationsView{}, err
	}
	return operationsView(site, ops[siteID]), nil
}

func operationsView(site domain.Site, o domain.SiteOperations) OperationsView {
	return OperationsView{
		SiteID: site.ID, ConsumptionLPH: site.ConsumptionLPH, TankCapacityLitres: site.TankCapacityLitres,
		FuelThresholdLitres: o.FuelThresholdLitres, VoltageMin: o.VoltageMin, VoltageMax: o.VoltageMax,
		RegistryStartedOn: o.RegistryStartedOn,
	}
}

// SaveOperations sets a site's operating values. Every value is replaced; a
// missing one is cleared. Needs the right to configure sites, within scope.
func (s *RegistryService) SaveOperations(ctx context.Context, actor domain.Actor, siteID string, in OperationsView) (OperationsView, error) {
	if !actor.Can(domain.PermSitesConfigure) {
		return OperationsView{}, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return OperationsView{}, apperrors.ErrNotFound
	}
	var problems []string
	positive := func(name string, v *float64, max float64) {
		if v != nil && (*v <= 0 || *v > max) {
			problems = append(problems, fmt.Sprintf("%s must be more than 0 and at most %g", name, max))
		}
	}
	positive("litres per hour", in.ConsumptionLPH, 1000)
	positive("tank size", in.TankCapacityLitres, 1_000_000)
	positive("voltage minimum", in.VoltageMin, 1000)
	positive("voltage maximum", in.VoltageMax, 1000)
	if in.FuelThresholdLitres != nil && (*in.FuelThresholdLitres < 0 || *in.FuelThresholdLitres > 1_000_000) {
		problems = append(problems, "the fuel threshold must be 0 or more")
	}
	if in.FuelThresholdLitres != nil && in.TankCapacityLitres != nil && *in.FuelThresholdLitres > *in.TankCapacityLitres {
		problems = append(problems, "the fuel threshold cannot be more than the tank size")
	}
	if (in.VoltageMin == nil) != (in.VoltageMax == nil) {
		problems = append(problems, "set both the voltage minimum and maximum, or neither")
	} else if in.VoltageMin != nil && *in.VoltageMin > *in.VoltageMax {
		problems = append(problems, "the voltage minimum cannot be more than the maximum")
	}
	if len(problems) > 0 {
		return OperationsView{}, invalidProblems(problems)
	}
	var out OperationsView
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		site, err := s.sites.GetByID(ctx, siteID)
		if err != nil {
			return err
		}
		if err := s.repo.SetFuelRate(ctx, siteID, in.ConsumptionLPH, in.TankCapacityLitres); err != nil {
			return err
		}
		ops := domain.SiteOperations{
			SiteID: siteID, RegistryStartedOn: in.RegistryStartedOn, FuelThresholdLitres: in.FuelThresholdLitres,
			VoltageMin: in.VoltageMin, VoltageMax: in.VoltageMax,
		}
		if err := s.repo.SaveOperations(ctx, ops, actor.UserID, s.clock.Now()); err != nil {
			return err
		}
		site.ConsumptionLPH, site.TankCapacityLitres = in.ConsumptionLPH, in.TankCapacityLitres
		out = operationsView(site, ops)
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "site.operations_changed", EntityType: "site", EntityID: siteID,
			Metadata: map[string]any{
				"consumption_lph": in.ConsumptionLPH, "tank_capacity_litres": in.TankCapacityLitres,
				"fuel_threshold_litres": in.FuelThresholdLitres, "voltage_min": in.VoltageMin, "voltage_max": in.VoltageMax,
			},
		})
	})
	if err == nil && in.VoltageMin != nil {
		// The save has succeeded; filling in earlier hours is a convenience, so
		// a failure here must not turn it into an error. The hourly job still runs.
		_, _ = s.BackfillVoltage(ctx, siteID)
	}
	return out, err
}

// FuelSettingsView is a site's fuel settings: the agreed litres per running
// hour, the tank size and the low-diesel threshold.
type FuelSettingsView struct {
	SiteID              string
	ConsumptionLPH      *float64
	TankCapacityLitres  *float64
	FuelThresholdLitres *float64
}

func (s *RegistryService) canSetFuel(actor domain.Actor) bool {
	return actor.Can(domain.PermFuelConfigure) || actor.Can(domain.PermSitesConfigure)
}

// FuelSettings reads a site's fuel settings.
func (s *RegistryService) FuelSettings(ctx context.Context, actor domain.Actor, siteID string) (FuelSettingsView, error) {
	if !s.canSetFuel(actor) {
		return FuelSettingsView{}, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return FuelSettingsView{}, apperrors.ErrNotFound
	}
	site, err := s.sites.GetByID(ctx, siteID)
	if err != nil {
		return FuelSettingsView{}, err
	}
	ops, err := s.repo.Operations(ctx, []string{siteID})
	if err != nil {
		return FuelSettingsView{}, err
	}
	return FuelSettingsView{
		SiteID: siteID, ConsumptionLPH: site.ConsumptionLPH, TankCapacityLitres: site.TankCapacityLitres,
		FuelThresholdLitres: ops[siteID].FuelThresholdLitres,
	}, nil
}

// SaveFuelSettings sets a site's litres per running hour, tank size and
// low-diesel threshold together; a nil value clears one. It is the narrow way in
// for the Diesel Manager, who may not change the site's voltage range or its
// registry start date (DECISIONS 100).
func (s *RegistryService) SaveFuelSettings(ctx context.Context, actor domain.Actor, siteID string, in FuelSettingsView) (FuelSettingsView, error) {
	if !s.canSetFuel(actor) {
		return FuelSettingsView{}, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return FuelSettingsView{}, apperrors.ErrNotFound
	}
	var problems []string
	positive := func(name string, v *float64, max float64) {
		if v != nil && (*v <= 0 || *v > max) {
			problems = append(problems, fmt.Sprintf("%s must be more than 0 and at most %g", name, max))
		}
	}
	positive("litres per hour", in.ConsumptionLPH, 1000)
	positive("tank size", in.TankCapacityLitres, 1_000_000)
	if in.FuelThresholdLitres != nil && (*in.FuelThresholdLitres < 0 || *in.FuelThresholdLitres > 1_000_000) {
		problems = append(problems, "the fuel threshold must be 0 or more")
	}
	if in.FuelThresholdLitres != nil && in.TankCapacityLitres != nil && *in.FuelThresholdLitres > *in.TankCapacityLitres {
		problems = append(problems, "the fuel threshold cannot be more than the tank size")
	}
	if len(problems) > 0 {
		return FuelSettingsView{}, invalidProblems(problems)
	}
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		if _, err := s.sites.GetByID(ctx, siteID); err != nil {
			return err
		}
		now := s.clock.Now()
		if err := s.repo.SetFuelRate(ctx, siteID, in.ConsumptionLPH, in.TankCapacityLitres); err != nil {
			return err
		}
		if err := s.repo.SetFuelThreshold(ctx, siteID, in.FuelThresholdLitres, actor.UserID, now); err != nil {
			return err
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "site.fuel_settings_changed", EntityType: "site", EntityID: siteID,
			Metadata: map[string]any{
				"consumption_lph": in.ConsumptionLPH, "tank_capacity_litres": in.TankCapacityLitres,
				"fuel_threshold_litres": in.FuelThresholdLitres,
			},
		})
	})
	in.SiteID = siteID
	return in, err
}

// ReasonInput is a new reason, or the changes to an existing one.
type ReasonInput struct {
	Code             string
	Component        string
	Subgroup         string
	Label            string
	NeedsNote        bool
	IncidentCategory domain.IncidentCategory
	Active           bool
}

var reasonComponents = map[string]bool{"grid": true, "generator": true, "rectifier": true, "other": true}

// AllReasons lists every reason, retired ones too, for the administrator who
// keeps the list.
func (s *RegistryService) AllReasons(ctx context.Context, actor domain.Actor) ([]domain.DowntimeReason, error) {
	if !actor.Can(domain.PermRolesManage) {
		return nil, apperrors.ErrForbidden
	}
	return s.repo.Reasons(ctx, false)
}

// SaveReason adds a reason (the code is made from the label) or changes the label,
// note rule and active flag of one. Retiring a reason never touches the entries
// that used it. Administrators only; recorded in the audit log.
func (s *RegistryService) SaveReason(ctx context.Context, actor domain.Actor, in ReasonInput, create bool) (domain.DowntimeReason, error) {
	if !actor.Can(domain.PermRolesManage) {
		return domain.DowntimeReason{}, apperrors.ErrForbidden
	}
	label := strings.TrimSpace(in.Label)
	if label == "" || len([]rune(label)) > 120 {
		return domain.DowntimeReason{}, invalid("give the reason a short label")
	}
	d := domain.DowntimeReason{
		Code: in.Code, Component: in.Component, Subgroup: strings.TrimSpace(in.Subgroup), Label: label,
		NeedsNote: in.NeedsNote, IncidentCategory: in.IncidentCategory, Active: in.Active,
	}
	if create {
		if !reasonComponents[d.Component] {
			return domain.DowntimeReason{}, invalid("choose grid, generator, rectifier or other")
		}
		if !domain.ValidIncidentCategory(d.IncidentCategory) {
			return domain.DowntimeReason{}, invalid("choose the incident category this fault is filed under")
		}
		d.Code = reasonCode(d.Component, label)
		// The same label twice is a duplicate; two labels that only start alike
		// get a numbered code.
		for n, base := 2, d.Code; ; n++ {
			existing, err := s.repo.Reason(ctx, d.Code)
			if err != nil {
				break // free
			}
			if strings.EqualFold(existing.Label, label) && existing.Component == d.Component {
				return domain.DowntimeReason{}, conflict("a reason with that label already exists")
			}
			d.Code = fmt.Sprintf("%s_%d", base, n)
		}
		d.Active = true
	}
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		if err := s.repo.SaveReason(ctx, d, create); err != nil {
			return err
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "registry.reason_saved", EntityType: "downtime_reason", EntityID: d.Code,
			Metadata: map[string]any{"created": create, "label": d.Label, "active": d.Active, "component": d.Component},
		})
	})
	if err != nil {
		return domain.DowntimeReason{}, err
	}
	return s.repo.Reason(ctx, d.Code)
}

// reasonCode makes a stable code from the component and label.
func reasonCode(component, label string) string {
	var b strings.Builder
	prev := '_'
	for _, r := range strings.ToLower(label) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			prev = r
		} else if prev != '_' {
			b.WriteRune('_')
			prev = '_'
		}
	}
	code := strings.Trim(b.String(), "_")
	if len(code) > 40 {
		code = strings.Trim(code[:40], "_")
	}
	return component + "_" + code
}

// incidentTitle names the incident a DOWN opens, within the incident title limit,
// however long the site name or the reason label is.
func incidentTitle(site, label string) string {
	const max = 120
	title := site + " down: " + label
	if r := []rune(title); len(r) > max {
		title = strings.TrimSpace(string(r[:max-1])) + "…"
	}
	return title
}

// reconcileIncidents keeps every outage incident in step with the record after
// any change to a site's status entries: an incident whose DOWN entry is now
// followed by an UP is restored at that UP's time, and the UP is linked to it.
// This is what makes "void the DOWN and enter it again" safe: the incident the
// new entry opens is restored by the UP already on record. Restoration that was
// already recorded is never moved here; a voided UP leaves a note instead.
func (s *RegistryService) reconcileIncidents(ctx context.Context, byID, siteID string) error {
	events, err := s.repo.ActiveEvents(ctx, []string{siteID}, s.clock.Now().Add(-registryLookback))
	if err != nil {
		return err
	}
	var status []domain.RegistryEvent
	for _, e := range events {
		if e.Track == domain.TrackStatus && e.Counts() {
			status = append(status, e)
		}
	}
	sort.SliceStable(status, func(i, j int) bool {
		if !status[i].OccurredAt.Equal(status[j].OccurredAt) {
			return status[i].OccurredAt.Before(status[j].OccurredAt)
		}
		return status[i].Seq < status[j].Seq
	})
	for i, down := range status {
		if down.Value != domain.StatusDown || down.IncidentID == "" {
			continue
		}
		for _, next := range status[i+1:] {
			if next.Value != domain.StatusUp {
				continue
			}
			if err := s.incidents.RestoreFromRegistry(ctx, byID, down.IncidentID, next.OccurredAt); err != nil {
				return err
			}
			if next.IncidentID == "" {
				if err := s.repo.SetIncident(ctx, next.ID, down.IncidentID); err != nil {
					return err
				}
			}
			break
		}
	}
	return nil
}
