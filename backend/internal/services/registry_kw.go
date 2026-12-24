package services

import (
	"context"
	"math"
	"math/rand/v2"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
)

// powerCatchUpSlots is how many finished slots a run fills in if it missed some,
// for example after a restart: an hour's worth for 15 minutes, three slots for an
// hour or a day. Older gaps stay empty, a reading is made up for the slot it
// stands for, not long afterwards.
func powerCatchUpSlots(interval time.Duration) int {
	n := int(time.Hour / interval)
	if n < 3 {
		n = 3
	}
	return n
}

// WithPowerInterval sets how often a reading is made: 15 minutes, an hour or a
// day (default 15 minutes). A setting of the system, never of a site owner.
func (s *RegistryService) WithPowerInterval(d time.Duration) *RegistryService {
	s.powerEvery = d
	return s
}

func (s *RegistryService) powerInterval() time.Duration {
	if domain.ValidPowerInterval(s.powerEvery) {
		return s.powerEvery
	}
	return domain.DefaultPowerInterval
}

// WithAmpsDivisor sets the number kW x 1000 is divided by to give amps. It is a
// setting of the system, never of a site owner (default 48).
func (s *RegistryService) WithAmpsDivisor(d float64) *RegistryService {
	s.ampsDivisor = d
	return s
}

func (s *RegistryService) divisor() float64 {
	if s.ampsDivisor > 0 {
		return s.ampsDivisor
	}
	return domain.DefaultAmpsDivisor
}

// newPowerReading makes the reading for one slot from a site's ranges, leaning on
// the previous reading's kW so the line is smooth. upMinutes is how much of the
// slot the site was up. It is false only if the ranges do not cover the slot.
func newPowerReading(siteID string, slot time.Time, interval time.Duration, upMinutes int, bands []domain.PowerBand, prev *float64, divisor float64, loc *time.Location, draw func() float64) (domain.PowerReading, bool) {
	var kw, lo, hi float64
	period := domain.PeriodDay
	if interval >= 24*time.Hour {
		var ok bool
		if kw, lo, hi, ok = domain.DailyKW(bands, prev, draw); !ok {
			return domain.PowerReading{}, false
		}
	} else {
		spec, pos := domain.PeriodAt(slot.In(loc))
		period = spec.Period
		found := false
		for _, b := range bands {
			if b.Period == spec.Period {
				kw, lo, hi, found = domain.NextKW(b, pos, prev, draw), domain.RoundKW(b.MinKW), domain.RoundKW(b.MaxKW), true
				break
			}
		}
		if !found {
			return domain.PowerReading{}, false
		}
	}
	return domain.PowerReading{
		SiteID: siteID, At: slot, Interval: interval, UpMinutes: upMinutes, Period: period, KW: kw,
		Amps: domain.AmpsFor(kw, divisor), KWh: domain.EnergyKWh(kw, upMinutes), RangeMin: lo, RangeMax: hi,
		AmpsDivisor: divisor, Source: domain.ReadingGenerated,
	}, true
}

// slotUpMinutes is how many whole minutes of [from, to) the site was not down.
// A slot the site was down for all of has none, and so no reading.
func slotUpMinutes(events []domain.RegistryEvent, from, to time.Time) int {
	total := int(to.Sub(from) / time.Minute)
	down := 0.0
	for _, sp := range domain.RegistrySpans(events, domain.TrackStatus, from, to) {
		if sp.Value == domain.StatusDown {
			down += sp.Minutes()
		}
	}
	up := total - int(math.Round(down))
	if up < 0 {
		return 0
	}
	return up
}

// countedReadings is what each stored reading still stands for, by the registry
// as it is now. A reading is made while the site reads up; an outage entered for
// that time afterwards (a past outage, a late DOWN approved) takes the reading's
// energy with it, or a report would show power drawn during an outage. The stored
// row is never changed, so voiding the outage brings it back: a reading whose slot
// is now down for all of its time is left out, and one now down for part of it
// keeps its kW and amps with its up minutes and kWh cut to the time the site was
// up. Every report built from readings goes through this.
func countedReadings(readings []domain.PowerReading, events []domain.RegistryEvent, now time.Time) []domain.PowerReading {
	out := make([]domain.PowerReading, 0, len(readings))
	for _, r := range readings {
		end := r.At.Add(r.Interval)
		if end.After(now) {
			end = now
		}
		up := slotUpMinutes(events, r.At, end)
		if up <= 0 {
			continue
		}
		if up < r.UpMinutes {
			r.UpMinutes = up
			r.KWh = domain.EnergyKWh(r.KW, up)
		}
		out = append(out, r)
	}
	return out
}

// GeneratePower makes the kW readings (DECISIONS 101, 102): for each active site
// whose five ranges are set, one reading for every finished slot of the system's
// interval (15 minutes, an hour or a day) it has not got yet, inside the range of
// the period the slot falls in (a day's reading is the average of its hours). A
// slot the site was down for all of has none, because there was no supply to read;
// one it was down for part of is read for the part it was up. At most a few slots
// are caught up. It returns how many readings it saved.
func (s *RegistryService) GeneratePower(ctx context.Context) (int, error) {
	now := s.clock.Now()
	sites, err := listAllActiveSites(ctx, s.sites)
	if err != nil {
		return 0, err
	}
	ids := make([]string, len(sites))
	for i, site := range sites {
		ids[i] = site.ID
	}
	profiles, err := s.repo.PowerRanges(ctx, ids)
	if err != nil {
		return 0, err
	}
	latest, err := s.repo.LatestPower(ctx, ids)
	if err != nil {
		return 0, err
	}
	interval := s.powerInterval()
	end := domain.SlotStart(now, interval, s.loc) // the last finished slot starts a slot before this
	earliest := end
	for i := 0; i < powerCatchUpSlots(interval); i++ {
		earliest = domain.PrevSlot(earliest, interval, s.loc)
	}
	events, err := s.repo.ActiveEvents(ctx, ids, earliest)
	if err != nil {
		return 0, err
	}
	bySite := groupBySite(events)
	draw := s.random
	if draw == nil {
		draw = rand.Float64
	}
	var out []domain.PowerReading
	for _, site := range sites {
		bands := profiles[site.ID]
		if !completeProfile(bands) {
			continue
		}
		var prev *float64
		first := earliest
		if l, ok := latest[site.ID]; ok {
			kw := l.KW
			prev = &kw
			// The first slot that starts after what the last reading stood for.
			if next := domain.SlotAtOrAfter(l.At.Add(l.Interval), interval, s.loc); next.After(first) {
				first = next
			}
		}
		for slot := first; slot.Before(end); slot = domain.NextSlot(slot, interval, s.loc) {
			up := slotUpMinutes(bySite[site.ID], slot, domain.NextSlot(slot, interval, s.loc))
			if up == 0 {
				continue
			}
			r, ok := newPowerReading(site.ID, slot, interval, up, bands, prev, s.divisor(), s.loc, draw)
			if !ok {
				break
			}
			out = append(out, r)
			kw := r.KW
			prev = &kw
		}
	}
	return s.repo.SavePower(ctx, out)
}

// BackfillPower makes the kW readings for a closed historical window, from
// since up to the last finished slot, for the named sites only (never every
// active site: the caller names exactly which ones have the registry history
// to read "up" minutes from). For seeding or recovery, never the live job:
// GeneratePower's own catch-up window is always short (powerCatchUpSlots) and
// resumes after its own last reading, never before it, so it cannot fill a
// gap that predates it. Each slot still skips a site down for all of it,
// still leans its reading on the one before it within this walk, and
// SavePower's own conflict handling never remakes a slot that already has
// one, so it is safe to call more than once or over an overlapping window.
func (s *RegistryService) BackfillPower(ctx context.Context, siteIDs []string, since time.Time) (int, error) {
	if len(siteIDs) == 0 {
		return 0, nil
	}
	candidates, err := s.sites.GetMany(ctx, siteIDs)
	if err != nil {
		return 0, err
	}
	var sites []domain.Site
	for _, site := range candidates {
		if site.Status == domain.SiteActive {
			sites = append(sites, site)
		}
	}
	if len(sites) == 0 {
		return 0, nil
	}
	ids := make([]string, len(sites))
	for i, site := range sites {
		ids[i] = site.ID
	}
	profiles, err := s.repo.PowerRanges(ctx, ids)
	if err != nil {
		return 0, err
	}
	interval := s.powerInterval()
	end := domain.SlotStart(s.clock.Now(), interval, s.loc)
	first := domain.SlotStart(since, interval, s.loc)
	events, err := s.repo.ActiveEvents(ctx, ids, first)
	if err != nil {
		return 0, err
	}
	bySite := groupBySite(events)
	draw := s.random
	if draw == nil {
		draw = rand.Float64
	}
	var out []domain.PowerReading
	for _, site := range sites {
		bands := profiles[site.ID]
		if !completeProfile(bands) {
			continue
		}
		var prev *float64
		for slot := first; slot.Before(end); slot = domain.NextSlot(slot, interval, s.loc) {
			up := slotUpMinutes(bySite[site.ID], slot, domain.NextSlot(slot, interval, s.loc))
			if up == 0 {
				continue
			}
			r, ok := newPowerReading(site.ID, slot, interval, up, bands, prev, s.divisor(), s.loc, draw)
			if !ok {
				break
			}
			out = append(out, r)
			kw := r.KW
			prev = &kw
		}
	}
	return s.repo.SavePower(ctx, out)
}

// PowerBandView is one period of a site's kW profile, with its fixed hours.
type PowerBandView struct {
	Period    domain.OperatingPeriod
	Label     string
	StartHour int
	EndHour   int
	Hours     int
	MinKW     *float64
	MaxKW     *float64
	MinAmps   *float64
	MaxAmps   *float64
}

// PowerProfileView is a site's kW ranges for the five periods, in day order.
type PowerProfileView struct {
	SiteID   string
	Periods  []PowerBandView
	Complete bool
	// Interval is how often a reading is made (the system's setting, not the site's).
	Interval time.Duration
}

func (s *RegistryService) powerProfileView(siteID string, bands []domain.PowerBand) PowerProfileView {
	by := map[domain.OperatingPeriod]domain.PowerBand{}
	for _, b := range bands {
		by[b.Period] = b
	}
	v := PowerProfileView{SiteID: siteID, Complete: completeProfile(bands), Interval: s.powerInterval()}
	for _, p := range domain.OperatingPeriods {
		row := PowerBandView{Period: p.Period, Label: p.Label, StartHour: p.StartHour, EndHour: p.EndHour, Hours: p.Hours()}
		if b, ok := by[p.Period]; ok {
			lo, hi := b.MinKW, b.MaxKW
			la, ha := domain.AmpsFor(lo, s.divisor()), domain.AmpsFor(hi, s.divisor())
			row.MinKW, row.MaxKW, row.MinAmps, row.MaxAmps = &lo, &hi, &la, &ha
		}
		v.Periods = append(v.Periods, row)
	}
	return v
}

// PowerProfile reads a site's kW ranges.
func (s *RegistryService) PowerProfile(ctx context.Context, actor domain.Actor, siteID string) (PowerProfileView, error) {
	if !actor.Can(domain.PermSitesConfigure) && !actor.Can(domain.PermRegistryRecord) {
		return PowerProfileView{}, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return PowerProfileView{}, apperrors.ErrNotFound
	}
	if _, err := s.sites.GetByID(ctx, siteID); err != nil {
		return PowerProfileView{}, err
	}
	all, err := s.repo.PowerRanges(ctx, []string{siteID})
	if err != nil {
		return PowerProfileView{}, err
	}
	return s.powerProfileView(siteID, all[siteID]), nil
}

// SavePowerProfile sets all five ranges at once; every period is required, so a
// live site can never be left without them. Needs the right to configure sites.
func (s *RegistryService) SavePowerProfile(ctx context.Context, actor domain.Actor, siteID string, bands []domain.PowerBand) (PowerProfileView, error) {
	if !actor.Can(domain.PermSitesConfigure) {
		return PowerProfileView{}, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return PowerProfileView{}, apperrors.ErrNotFound
	}
	for i := range bands {
		bands[i].MinKW, bands[i].MaxKW = domain.RoundKW(bands[i].MinKW), domain.RoundKW(bands[i].MaxKW)
	}
	if problems := domain.ValidatePowerProfile(bands); len(problems) > 0 {
		return PowerProfileView{}, invalidProblems(problems)
	}
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		if _, err := s.sites.GetByID(ctx, siteID); err != nil {
			return err
		}
		if err := s.repo.SavePowerRanges(ctx, siteID, bands, actor.UserID, s.clock.Now()); err != nil {
			return err
		}
		ranges := map[string][2]float64{}
		for _, b := range bands {
			ranges[string(b.Period)] = [2]float64{b.MinKW, b.MaxKW}
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "site.power_ranges_changed", EntityType: "site", EntityID: siteID,
			Metadata: map[string]any{"ranges_kw": ranges},
		})
	})
	if err != nil {
		return PowerProfileView{}, err
	}
	return s.powerProfileView(siteID, bands), nil
}

// PowerDaySummary adds a day's readings up. Energy is the sum of the readings'
// own energy, never worked out separately. A day is complete only when it has
// finished and every slot of the system's interval in which the site was up has
// its reading (96, 24 or 1 for a day with no outage), made at today's interval and
// covering all the time the site was up. A day read at more than one interval,
// because the setting was changed during it, or one the site went live in part of
// the way through, is not complete.
type PowerDaySummary struct {
	Readings int
	// Expected is the slots of the day that have finished, less those the site was
	// down for all of: the whole day once it is over, the slots so far while it is
	// going (and a slot still running only if it already has its reading, as the
	// first reading of a site that has just gone live does).
	Expected int
	Interval time.Duration
	KWh      float64
	MaxAmps  float64
	Complete bool
}

// PowerDayView is one day of a site's readings with its totals.
type PowerDayView struct {
	Date     time.Time
	Readings []domain.PowerReading
	Summary  PowerDaySummary
}

// PowerDay returns a site's readings for one local day with the day's kWh and
// highest amps. For whoever holds registry.detail.
func (s *RegistryService) PowerDay(ctx context.Context, actor domain.Actor, siteID string, date time.Time) (PowerDayView, error) {
	if !actor.Can(domain.PermRegistryRead) || !actor.Can(domain.PermRegistryDetail) {
		return PowerDayView{}, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return PowerDayView{}, apperrors.ErrNotFound
	}
	if _, err := s.sites.GetByID(ctx, siteID); err != nil {
		return PowerDayView{}, err
	}
	dayStart := s.midnight(date)
	dayEnd := s.midnight(dayStart.AddDate(0, 0, 1).Add(time.Hour))
	readings, err := s.repo.PowerReadings(ctx, siteID, dayStart, dayEnd)
	if err != nil {
		return PowerDayView{}, err
	}
	events, err := s.repo.ActiveEvents(ctx, []string{siteID}, dayStart)
	if err != nil {
		return PowerDayView{}, err
	}
	now := s.clock.Now()
	readings = countedReadings(readings, events, now)
	interval := s.powerInterval()
	expected, complete := powerCoverage(readings, events, dayStart, dayEnd, interval, now, s.loc)
	sum := PowerDaySummary{Readings: len(readings), Expected: expected, Interval: interval}
	for _, r := range readings {
		sum.KWh += r.KWh
		sum.MaxAmps = math.Max(sum.MaxAmps, r.Amps)
	}
	sum.KWh = domain.RoundKWh(sum.KWh)
	sum.Complete = !dayEnd.After(now) && complete
	return PowerDayView{Date: dayStart, Readings: readings, Summary: sum}, nil
}

// powerCoverage says how many readings [from, to) should have and whether it has
// exactly those: one for each slot of the system's interval that has finished and
// that the site was up for some of (a slot still running counts only if it
// already has its reading, as a site's first reading does), each made at that
// interval and covering all the time the site was up, and nothing else. readings
// are the readings whose slot starts in [from, to). It does not ask whether the
// range is over: the caller does.
func powerCoverage(readings []domain.PowerReading, events []domain.RegistryEvent, from, to time.Time, interval time.Duration, now time.Time, loc *time.Location) (expected int, complete bool) {
	have := map[time.Time]domain.PowerReading{}
	for _, r := range readings {
		have[r.At.UTC()] = r
	}
	complete = true
	matched := 0
	for slot := domain.SlotStart(from, interval, loc); slot.Before(to); slot = domain.NextSlot(slot, interval, loc) {
		if slot.Before(from) {
			continue
		}
		next := domain.NextSlot(slot, interval, loc)
		_, read := have[slot.UTC()]
		if next.After(now) && !read {
			break // a slot not over yet is not expected yet
		}
		upTo := next
		if upTo.After(now) {
			upTo = now
		}
		up := slotUpMinutes(events, slot, upTo)
		if up == 0 {
			continue
		}
		expected++
		if r, ok := have[slot.UTC()]; ok && r.Interval == interval && r.UpMinutes == up {
			matched++
		} else {
			complete = false
		}
	}
	if len(readings) != matched {
		complete = false // a reading at another interval, or one for time the site was down
	}
	return expected, complete
}
