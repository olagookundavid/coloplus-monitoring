package services

import (
	"context"
	"math"
	"sort"
	"strings"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
	"coloplus-backend/internal/ports"
)

// Daily reports filled from the uptime registry (decision 077). From a site's
// registry start date its reports are drafted from the registry's entries, so a
// reporter checks and submits them instead of typing the same facts twice. The
// workflow after that is unchanged: a second person approves, an approved
// report never changes, and a later change goes through a correction. Before the
// start date, and for sites with none, periods are typed by hand as before.

// WithRegistry lets the service read the registry and find the people who
// report on a site.
func (s *ReportService) WithRegistry(r ports.RegistryRepository, users ports.UserRepository) *ReportService {
	s.registry, s.users = r, users
	return s
}

const registryDayMessage = "this day comes from the uptime registry; change the registry entries instead"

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
}

// deriveFromRegistry works out the day's intervals, the hours the generator ran
// and the reasons the site was down. A day still going is cut at the current
// minute: an observation cannot end in the future.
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
		r, err := s.registry.Reason(ctx, sp.Event.ReasonCode)
		if err != nil {
			return registryDay{}, err
		}
		text := reasonText(r)
		if sp.Event.Note != "" {
			text += " (" + sp.Event.Note + ")"
		}
		reasons = append(reasons, text)
	}
	day.OutageReason = truncateRunes(strings.Join(reasons, "; "), 1000)
	return day, nil
}

func truncateRunes(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

// DraftFromRegistryFor drafts the day's report from the registry for a reporter
// who asked for it. It is safe to repeat: a day that already has a report
// returns it, and created is false.
func (s *ReportService) DraftFromRegistryFor(ctx context.Context, actor domain.Actor, siteID string, date time.Time) (domain.DailyReport, bool, error) {
	if !actor.Can(domain.PermReportsCreate) {
		return domain.DailyReport{}, false, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return domain.DailyReport{}, false, apperrors.ErrNotFound
	}
	return s.draftFromRegistry(ctx, siteID, date, actor.UserID)
}

func (s *ReportService) draftFromRegistry(ctx context.Context, siteID string, date time.Time, authorID string) (domain.DailyReport, bool, error) {
	if date.After(s.today()) {
		return domain.DailyReport{}, false, invalid("a report cannot be for a future date")
	}
	var out domain.DailyReport
	created := false
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		if s.registry == nil {
			return invalid("the uptime registry is not available")
		}
		if err := s.registry.LockSite(ctx, siteID); err != nil {
			return err
		}
		if existing, found, err := s.reports.AnyForDay(ctx, siteID, date); err != nil {
			return err
		} else if found {
			out = existing
			return nil
		}
		site, err := s.sites.GetByID(ctx, siteID)
		if err != nil {
			return err
		}
		if site.Status == domain.SiteSuspended {
			return invalid("this site is suspended and cannot receive reports")
		}
		if err := s.ensureOpen(ctx, date); err != nil {
			return err
		}
		if from, err := s.dayFromRegistry(ctx, siteID, date); err != nil {
			return err
		} else if !from {
			return conflict("this day is before the site started on the uptime registry; type its periods by hand")
		}
		day, err := s.deriveFromRegistry(ctx, site, date)
		if err != nil {
			return err
		}
		if len(day.Intervals) == 0 {
			return invalid("nothing has been recorded for this day yet")
		}
		if problems := domain.ValidateIntervals(site, date, day.Intervals, s.clock.Now(), s.loc); len(problems) > 0 {
			return invalidProblems(problems)
		}
		rev, err := s.reports.NextRevision(ctx, siteID, date)
		if err != nil {
			return err
		}
		hours := day.GeneratorHours
		if out, err = s.reports.Create(ctx, domain.DailyReport{
			SiteID: siteID, Date: date, Revision: rev, Status: domain.ReportDraft, AuthorID: authorID,
			Intervals: day.Intervals, GeneratorHours: &hours, OutageReason: day.OutageReason, Source: domain.SourceRegistry,
		}); err != nil {
			return err
		}
		created = true
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: authorID, Action: "report.drafted_from_registry", EntityType: "daily_report", EntityID: out.ID,
			Metadata: map[string]any{"site_id": siteID, "date": dateString(date), "outage_minutes": outageMinutes(day.Intervals)},
		})
	})
	return out, created, err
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

// refreshFromRegistry re-reads a registry draft's periods from the registry as
// it stands now, keeping the notes. It runs inside the caller's transaction on a
// report already locked and editable.
// rowVersion is the version the caller last saw, so two people editing the
// same draft cannot silently overwrite each other.
func (s *ReportService) refreshFromRegistry(ctx context.Context, r domain.DailyReport, outageReason string, rowVersion int) (domain.DailyReport, error) {
	site, err := s.sites.GetByID(ctx, r.SiteID)
	if err != nil {
		return r, err
	}
	day, err := s.deriveFromRegistry(ctx, site, r.Date)
	if err != nil {
		return r, err
	}
	if len(day.Intervals) == 0 {
		return r, invalid("nothing has been recorded for this day yet")
	}
	if problems := domain.ValidateIntervals(site, r.Date, day.Intervals, s.clock.Now(), s.loc); len(problems) > 0 {
		return r, invalidProblems(problems)
	}
	hours := day.GeneratorHours
	r.Intervals, r.GeneratorHours = day.Intervals, &hours
	switch reason := strings.TrimSpace(outageReason); {
	case reason != "":
		r.OutageReason = reason
	case r.OutageReason == "":
		r.OutageReason = day.OutageReason
	}
	return s.reports.SaveDraft(ctx, r, rowVersion)
}

// ChangedAfterApproval says whether the registry now disagrees with an approved
// registry report: re-deriving the day gives different outage minutes. The
// approved figures stand either way; a difference is a reason to correct.
func (s *ReportService) ChangedAfterApproval(ctx context.Context, siteID string, date time.Time) (bool, error) {
	date = time.Date(date.Year(), date.Month(), date.Day(), 0, 0, 0, 0, time.UTC)
	approved, err := s.reports.ApprovedBetween(ctx, siteID, date, date)
	if err != nil {
		return false, err
	}
	if len(approved) == 0 || approved[0].Source != domain.SourceRegistry {
		return false, nil
	}
	rep := approved[0]
	site, err := s.sites.GetByID(ctx, siteID)
	if err != nil {
		return false, err
	}
	day, err := s.deriveFromRegistry(ctx, site, date)
	if err != nil {
		return false, err
	}
	dayStart, _ := domain.DayBounds(date, s.loc)
	return !domain.SameOutage(rep.Intervals, day.Intervals, dayStart), nil
}

// DraftYesterday drafts, for every active site on the registry, yesterday's
// report when it has none yet. The person who made the most registry entries
// that day among the site's reporters is the author; a site with no reporter is
// skipped and counted. It returns how many drafts it made and how many sites it
// could not draft for.
func (s *ReportService) DraftYesterday(ctx context.Context) (made, skipped int, err error) {
	if s.registry == nil || s.users == nil {
		return 0, 0, nil
	}
	yesterday := s.today().AddDate(0, 0, -1)
	sites, err := listAllActiveSites(ctx, s.sites)
	if err != nil {
		return 0, 0, err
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
			return made, skipped, err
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
		if _, found, err := s.reports.AnyForDay(ctx, site.ID, yesterday); err != nil {
			return made, skipped, err
		} else if found {
			continue
		}
		author, err := s.registryAuthor(ctx, site.ID, yesterday)
		if err != nil {
			return made, skipped, err
		}
		if author == "" {
			skipped++
			continue
		}
		if _, created, err := s.draftFromRegistry(ctx, site.ID, yesterday, author); err != nil {
			// One site's problem (a closed month, a day with nothing recorded)
			// must not stop the rest.
			skipped++
		} else if created {
			made++
		}
	}
	return made, skipped, nil
}

// registryAuthor picks who a drafted report is filed under: the reporter
// assigned to the site who made the most registry entries that day, otherwise
// the first assigned reporter by name, otherwise nobody. Any reporter on the
// site can check and submit the draft whoever it is filed under.
func (s *ReportService) registryAuthor(ctx context.Context, siteID string, date time.Time) (string, error) {
	reporters, err := s.users.UsersWithPermission(ctx, domain.PermReportsCreate, siteID)
	if err != nil || len(reporters) == 0 {
		return "", err
	}
	sort.Slice(reporters, func(i, j int) bool { return reporters[i].FullName < reporters[j].FullName })
	dayStart, dayEnd := domain.DayBounds(date, s.loc)
	events, err := s.registry.SiteEvents(ctx, siteID, dayStart, dayEnd)
	if err != nil {
		return "", err
	}
	count := map[string]int{}
	for _, e := range events {
		count[e.EnteredBy]++
	}
	best, bestN := reporters[0].ID, count[reporters[0].ID]
	for _, u := range reporters[1:] {
		if count[u.ID] > bestN {
			best, bestN = u.ID, count[u.ID]
		}
	}
	return best, nil
}
