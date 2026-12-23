package services

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
	"coloplus-backend/internal/ports"
)

// Check-ins (DECISIONS 106). A person attests that a site was up from where it was
// last tracked until now, with any downtime inside the span entered beside it as a
// past outage. Time inside a check-in is verified; the rest still reads UP but is
// unverified. Verified time and compliance are Coloplus's own: every method here is
// closed to the customer.

// WithCheckins turns on check-ins and the compliance figures.
func (s *RegistryService) WithCheckins(r ports.CheckinRepository) *RegistryService {
	s.checkins = r
	return s
}

func (s *RegistryService) checkinGap() time.Duration {
	if g := s.rules.CheckinGap; g > 0 {
		return g
	}
	return domain.DefaultCheckinGap
}

// CheckinGap is the longest acceptable time between updates; compliance is counted
// in slots of this length.
func (s *RegistryService) CheckinGap() time.Duration { return s.checkinGap() }

const maxCheckinOutages = 20

// CheckinInput is one check-in: the time the site was last seen up (now when left
// out), and the downtime that fell inside the span.
type CheckinInput struct {
	To        *time.Time
	Note      string
	Outages   []PastOutageInput
	ClientKey string
}

// CheckinResult is what a check-in wrote.
type CheckinResult struct {
	Checkin domain.Checkin
	Outages []PastOutageResult
	// Repeated is set when the same client key had already been recorded.
	Repeated bool
}

func outageKey(key string, i int) string {
	if key == "" {
		return ""
	}
	return key + ":o" + strconv.Itoa(i)
}

func (s *RegistryService) staffOnly(actor domain.Actor) error {
	if !isStaff(actor) {
		return apperrors.ErrForbidden
	}
	return nil
}

// RecordCheckin attests that the site was up from where it was last tracked until
// to. Downtime inside that span goes in the same request and the same transaction,
// each as a past outage with every rule of one (permission, backdating window,
// closed months, no overlap), so nothing is half recorded. The site has to be UP at
// to, and to cannot be earlier than the end of the last check-in. A span longer than
// domain.MaxCheckinSpan is cut and says so.
func (s *RegistryService) RecordCheckin(ctx context.Context, actor domain.Actor, siteID string, in CheckinInput) (CheckinResult, error) {
	if s.checkins == nil {
		return CheckinResult{}, apperrors.ErrUnavailable
	}
	if !actor.Can(domain.PermRegistryRecord) || s.staffOnly(actor) != nil {
		return CheckinResult{}, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return CheckinResult{}, apperrors.ErrNotFound
	}
	note := strings.TrimSpace(in.Note)
	if len([]rune(note)) > maxRegistryNote {
		return CheckinResult{}, invalid("the note can be at most %d characters", maxRegistryNote)
	}
	if len(in.Outages) > maxCheckinOutages {
		return CheckinResult{}, invalid("a check-in can carry at most %d downtime windows", maxCheckinOutages)
	}
	now := s.clock.Now()
	to := now
	if in.To != nil {
		to = *in.To
	}
	switch {
	case to.After(now.Add(time.Minute)):
		return CheckinResult{}, invalid("a check-in cannot be for a time in the future")
	case now.Sub(to) > registryLookback:
		return CheckinResult{}, invalid("that time is too far back to enter here")
	}
	if to.After(now) {
		to = now
	}

	if in.ClientKey != "" {
		if prior, found, err := s.checkins.FindByClientKey(ctx, actor.UserID, in.ClientKey); err != nil {
			return CheckinResult{}, err
		} else if found {
			return s.priorCheckin(ctx, actor, prior, in), nil
		}
	}

	var out CheckinResult
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		if err := s.repo.LockSite(ctx, siteID); err != nil {
			return err
		}
		// Asked again under the lock: a twin request that was waiting on it sees
		// the first one's check-in here, before its span moves on.
		if in.ClientKey != "" {
			if prior, found, err := s.checkins.FindByClientKey(ctx, actor.UserID, in.ClientKey); err != nil {
				return err
			} else if found {
				out = s.priorCheckin(ctx, actor, prior, in)
				return nil
			}
		}
		site, err := s.sites.GetByID(ctx, siteID)
		if err != nil {
			return err
		}
		if site.Status != domain.SiteActive {
			return invalid("this site is not in service")
		}
		var last *time.Time
		if ends, err := s.checkins.LastEnds(ctx, []string{siteID}); err != nil {
			return err
		} else if t, ok := ends[siteID]; ok {
			last = &t
		}
		from, clamped, ok := domain.CheckinSpan(last, to, s.loc)
		if !ok {
			return conflict("this site was already tracked until %s; give a later time", last.In(s.loc).Format("2 Jan 15:04"))
		}

		// The downtime has to fall inside what is being attested, and goes in first
		// so the site's state at the end of the span is read after it.
		for i, o := range in.Outages {
			if o.From.IsZero() || o.To.IsZero() || o.From.Before(from) || o.To.After(to) {
				return invalid("each downtime window has to fall inside the time you are tracking, %s to %s",
					from.In(s.loc).Format("2 Jan 15:04"), to.In(s.loc).Format("2 Jan 15:04"))
			}
			if o.ClientKey == "" {
				o.ClientKey = outageKey(in.ClientKey, i)
			}
			res, err := s.RecordPastOutage(ctx, actor, siteID, o)
			if err != nil {
				return err
			}
			out.Outages = append(out.Outages, res)
		}

		events, err := s.repo.ActiveEvents(ctx, []string{siteID}, to)
		if err != nil {
			return err
		}
		if st := domain.StateAt(events, domain.TrackStatus, to); st.Value != domain.StatusUp {
			return conflict("the site is not UP at that time: record it back up, or clear the sign of an outage, before tracking it as up")
		}

		out.Checkin, err = s.checkins.Insert(ctx, domain.Checkin{
			SiteID: siteID, CoversFrom: from, CoversTo: to, EnteredAt: now, EnteredBy: actor.UserID,
			Note: note, Clamped: clamped, State: domain.EventActive, ClientKey: in.ClientKey,
		})
		if err != nil {
			return err
		}
		// A check-in starts the site's registry only inside the backdating window,
		// as a live entry would: an older first check-in would otherwise make days
		// read UP with no second person (DECISIONS 106).
		if start, ok := s.checkinRegistryStart(from, to, now); ok {
			if closed, err := s.periods.IsClosed(ctx, start); err != nil {
				return err
			} else if !closed {
				if err := s.repo.StartRegistry(ctx, siteID, localDay(start, s.loc)); err != nil {
					return err
				}
			}
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "registry.checkin_recorded", EntityType: "registry_checkin", EntityID: out.Checkin.ID,
			Metadata: map[string]any{
				"site_id": siteID, "from": from.UTC().Format(time.RFC3339), "to": to.UTC().Format(time.RFC3339),
				"clamped": clamped, "live": out.Checkin.Live(), "outages": len(out.Outages),
			},
		})
	})
	if err != nil && in.ClientKey != "" && errors.Is(err, apperrors.ErrConflict) {
		if prior, found, ferr := s.checkins.FindByClientKey(ctx, actor.UserID, in.ClientKey); ferr == nil && found {
			return s.priorCheckin(ctx, actor, prior, in), nil
		}
	}
	return out, err
}

// checkinRegistryStart is the time a check-in may start a site's registry from:
// its start, held to the backdating window. A check-in that ends before the
// window starts nothing.
func (s *RegistryService) checkinRegistryStart(from, to, now time.Time) (time.Time, bool) {
	earliest := now.Add(-s.rules.BackdateWindow)
	if to.Before(earliest) {
		return time.Time{}, false
	}
	if from.Before(earliest) {
		return earliest, true
	}
	return from, true
}

// priorCheckin answers a retry with what the first request made.
func (s *RegistryService) priorCheckin(ctx context.Context, actor domain.Actor, prior domain.Checkin, in CheckinInput) CheckinResult {
	res := CheckinResult{Checkin: prior, Repeated: true}
	for i := range in.Outages {
		key := in.Outages[i].ClientKey
		if key == "" {
			key = outageKey(in.ClientKey, i)
		}
		if o, found, err := s.priorPastOutage(ctx, actor, key); err == nil && found {
			res.Outages = append(res.Outages, o)
		}
	}
	return res
}

// VoidCheckin withdraws a check-in that was wrong, with a reason. The time it
// covered goes back to unverified; the downtime entered with it is voided
// separately, as any entry is. The person who made it, or a supervisor, can do it.
func (s *RegistryService) VoidCheckin(ctx context.Context, actor domain.Actor, id, reason string) (domain.Checkin, error) {
	if s.checkins == nil {
		return domain.Checkin{}, apperrors.ErrUnavailable
	}
	if !actor.Can(domain.PermRegistryRecord) || s.staffOnly(actor) != nil {
		return domain.Checkin{}, apperrors.ErrForbidden
	}
	reason = strings.TrimSpace(reason)
	if reason == "" {
		return domain.Checkin{}, invalid("say why this check-in is being voided")
	}
	c, err := s.checkins.Get(ctx, id, false)
	if err != nil {
		return domain.Checkin{}, err
	}
	if !actor.CanAccessSite(c.SiteID) {
		return domain.Checkin{}, apperrors.ErrNotFound
	}
	if c.EnteredBy != actor.UserID && !actor.Can(domain.PermRegistryApprove) {
		return domain.Checkin{}, apperrors.ErrForbidden
	}
	var out domain.Checkin
	err = s.tx.WithTx(ctx, func(ctx context.Context) error {
		if err := s.repo.LockSite(ctx, c.SiteID); err != nil {
			return err
		}
		ok, err := s.checkins.Void(ctx, id, actor.UserID, reason, s.clock.Now())
		if err != nil {
			return err
		}
		if !ok {
			return conflict("this check-in was already voided")
		}
		if out, err = s.checkins.Get(ctx, id, false); err != nil {
			return err
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "registry.checkin_voided", EntityType: "registry_checkin", EntityID: id,
			Metadata: map[string]any{"site_id": c.SiteID, "entered_by": c.EnteredBy, "reason": reason},
		})
	})
	return out, err
}

// SiteTracking is a site's check-ins and where it is tracked to.
type SiteTracking struct {
	Checkins []domain.Checkin
	// TrackedUntil is where the last check-in ended, nil when the site was never
	// checked in; DueAt is when the next update is due under the longest acceptable gap.
	TrackedUntil *time.Time
	DueAt        *time.Time
	Gap          time.Duration
}

// SiteCheckins lists the check-ins that reach into [from, to], newest first, for
// Coloplus staff on the site.
func (s *RegistryService) SiteCheckins(ctx context.Context, actor domain.Actor, siteID string, from, to time.Time) (SiteTracking, error) {
	if s.checkins == nil {
		return SiteTracking{}, apperrors.ErrUnavailable
	}
	if !actor.Can(domain.PermRegistryRead) || s.staffOnly(actor) != nil {
		return SiteTracking{}, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return SiteTracking{}, apperrors.ErrNotFound
	}
	if _, err := s.sites.GetByID(ctx, siteID); err != nil {
		return SiteTracking{}, err
	}
	first, last := s.midnight(from), s.midnight(to).AddDate(0, 0, 1)
	if !last.After(first) {
		return SiteTracking{}, invalid("the first day cannot be after the last")
	}
	if int(last.Sub(first)/(24*time.Hour)) > maxRegistryDays {
		return SiteTracking{}, invalid("ask for at most %d days at a time", maxRegistryDays)
	}
	list, err := s.checkins.List(ctx, siteID, first, last)
	if err != nil {
		return SiteTracking{}, err
	}
	out := SiteTracking{Checkins: list, Gap: s.checkinGap()}
	ends, err := s.checkins.LastEnds(ctx, []string{siteID})
	if err != nil {
		return SiteTracking{}, err
	}
	if t, ok := ends[siteID]; ok {
		due := t.Add(out.Gap)
		out.TrackedUntil, out.DueAt = &t, &due
	}
	return out, nil
}

// ComplianceInput selects the sites and days of a compliance report.
type ComplianceInput struct {
	From, To time.Time
	Region   string
	SiteID   string
}

// ComplianceDay is one day's figures for one site.
type ComplianceDay struct {
	Date    time.Time
	Figures domain.ComplianceFigures
}

// SiteCompliance is one site's figures over the range.
type SiteCompliance struct {
	Site         domain.Site
	Totals       domain.ComplianceFigures
	TrackedUntil *time.Time
	// Days is filled for a range of up to 31 days.
	Days []ComplianceDay
}

// ComplianceReport is how well the sites in scope were tracked.
type ComplianceReport struct {
	From, To time.Time
	Gap      time.Duration
	Totals   domain.ComplianceFigures
	Sites    []SiteCompliance
}

const maxComplianceDayRows = 31

// Compliance reports how well each site was tracked from its registry start day:
// verified time, and the share of expected updates made as they should be. Figures
// are summed minutes and counts, never an average of percentages. Needs
// registry.compliance and is closed to the customer.
func (s *RegistryService) Compliance(ctx context.Context, actor domain.Actor, in ComplianceInput) (ComplianceReport, error) {
	if s.checkins == nil {
		return ComplianceReport{}, apperrors.ErrUnavailable
	}
	if !actor.Can(domain.PermRegistryCompliance) || s.staffOnly(actor) != nil {
		return ComplianceReport{}, apperrors.ErrForbidden
	}
	now := s.clock.Now()
	first, last := s.midnight(in.From), s.midnight(in.To)
	if today := s.midnight(now); last.After(today) {
		last = today
	}
	if first.After(last) {
		return ComplianceReport{}, invalid("the first day cannot be after the last")
	}
	days := int(last.Sub(first)/(24*time.Hour)) + 1
	if days > maxRegistryDays {
		return ComplianceReport{}, invalid("ask for at most %d days at a time", maxRegistryDays)
	}
	sites, err := s.scopedSites(ctx, actor, in.Region)
	if err != nil {
		return ComplianceReport{}, err
	}
	if in.SiteID != "" {
		var one []domain.Site
		for _, site := range sites {
			if site.ID == in.SiteID {
				one = append(one, site)
			}
		}
		if len(one) == 0 {
			return ComplianceReport{}, apperrors.ErrNotFound
		}
		sites = one
	}
	report := ComplianceReport{From: first, To: last, Gap: s.checkinGap(), Sites: []SiteCompliance{}}
	if len(sites) == 0 {
		return report, nil
	}
	ids := make([]string, len(sites))
	for i, site := range sites {
		ids[i] = site.ID
	}
	end := last.AddDate(0, 0, 1)
	if end.After(now) {
		end = now
	}
	ops, err := s.repo.Operations(ctx, ids)
	if err != nil {
		return ComplianceReport{}, err
	}
	events, err := s.repo.ActiveEvents(ctx, ids, first)
	if err != nil {
		return ComplianceReport{}, err
	}
	checks, err := s.checkins.Active(ctx, ids, first, end)
	if err != nil {
		return ComplianceReport{}, err
	}
	ends, err := s.checkins.LastEnds(ctx, ids)
	if err != nil {
		return ComplianceReport{}, err
	}
	evBy := groupBySite(events)
	ckBy := map[string][]domain.Checkin{}
	for _, c := range checks {
		ckBy[c.SiteID] = append(ckBy[c.SiteID], c)
	}

	for _, site := range sites {
		rs := ops[site.ID].RegistryStartedOn
		if rs == nil {
			continue // not on the registry: nothing is expected of it yet
		}
		startDay := time.Date(rs.Year(), rs.Month(), rs.Day(), 0, 0, 0, 0, s.loc)
		row := SiteCompliance{Site: site}
		if t, ok := ends[site.ID]; ok {
			row.TrackedUntil = &t
		}
		for d := first; !d.After(last); d = d.AddDate(0, 0, 1) {
			if d.Before(startDay) {
				continue
			}
			windowEnd := d.AddDate(0, 0, 1)
			if windowEnd.After(now) {
				windowEnd = now
			}
			f := domain.Compliance(evBy[site.ID], ckBy[site.ID], d, windowEnd, report.Gap, s.loc)
			if f.EligibleMinutes == 0 {
				continue
			}
			row.Totals.Sum(f)
			if days <= maxComplianceDayRows {
				row.Days = append(row.Days, ComplianceDay{Date: d, Figures: f})
			}
		}
		if row.Totals.EligibleMinutes == 0 {
			continue
		}
		report.Totals.Sum(row.Totals)
		report.Sites = append(report.Sites, row)
	}
	return report, nil
}
