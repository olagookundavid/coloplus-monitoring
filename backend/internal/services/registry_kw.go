package services

import (
	"context"
	"math"
	"math/rand/v2"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
)

// powerCatchUpSlots is how many finished five-minute slots a run fills in if it
// missed some, for example after a restart: one hour. Older gaps stay empty, a
// reading is made up for the slot it stands for, not long afterwards.
const powerCatchUpSlots = 12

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
// the previous reading's kW so the line is smooth. It is false only if the
// ranges do not cover the slot's period.
func newPowerReading(siteID string, slot time.Time, bands []domain.PowerBand, prev *float64, divisor float64, loc *time.Location, draw func() float64) (domain.PowerReading, bool) {
	spec, pos := domain.PeriodAt(slot.In(loc))
	for _, b := range bands {
		if b.Period != spec.Period {
			continue
		}
		kw := domain.NextKW(b, pos, prev, draw)
		return domain.PowerReading{
			SiteID: siteID, At: slot, Period: spec.Period, KW: kw, Amps: domain.AmpsFor(kw, divisor),
			KWh: domain.EnergyKWh(kw), RangeMin: domain.RoundKW(b.MinKW), RangeMax: domain.RoundKW(b.MaxKW),
			AmpsDivisor: divisor, Source: domain.ReadingGenerated,
		}, true
	}
	return domain.PowerReading{}, false
}

// slotWasDown reports whether the site was down at any time in the slot.
func slotWasDown(events []domain.RegistryEvent, slot time.Time) bool {
	return hourWasDown(events, slot, slot.Add(domain.PowerSlot))
}

// GeneratePower makes the kW readings (DECISIONS 101): for each active site whose
// five ranges are set, one reading for every finished five-minute slot it has not
// got yet (at most the last hour), inside the range of the period the slot falls
// in. A slot in which the site was down has none, because there was no supply to
// read. It returns how many readings it saved.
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
	end := now.Truncate(domain.PowerSlot) // the last finished slot starts a slot before this
	events, err := s.repo.ActiveEvents(ctx, ids, end.Add(-(powerCatchUpSlots+1)*domain.PowerSlot-time.Hour))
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
		first := end.Add(-powerCatchUpSlots * domain.PowerSlot)
		if l, ok := latest[site.ID]; ok {
			kw := l.KW
			prev = &kw
			if next := l.At.Add(domain.PowerSlot); next.After(first) {
				first = next
			}
		}
		for slot := first; slot.Before(end); slot = slot.Add(domain.PowerSlot) {
			if slotWasDown(bySite[site.ID], slot) {
				continue
			}
			r, ok := newPowerReading(site.ID, slot, bands, prev, s.divisor(), s.loc, draw)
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
}

func (s *RegistryService) powerProfileView(siteID string, bands []domain.PowerBand) PowerProfileView {
	by := map[domain.OperatingPeriod]domain.PowerBand{}
	for _, b := range bands {
		by[b.Period] = b
	}
	v := PowerProfileView{SiteID: siteID, Complete: completeProfile(bands)}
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
// own five-minute energy, never worked out separately. A day is complete only
// when it has finished and every slot in which the site was up has its reading.
type PowerDaySummary struct {
	Readings int
	Expected int // 288 less the slots the site was down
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

// PowerDay returns a site's readings for one local day (every five minutes) with
// the day's kWh and highest amps. For whoever holds registry.detail.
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
	down := 0
	for slot := dayStart; slot.Before(dayEnd); slot = slot.Add(domain.PowerSlot) {
		if slotWasDown(events, slot) {
			down++
		}
	}
	sum := PowerDaySummary{Readings: len(readings), Expected: s.slotsIn(dayStart, dayEnd) - down}
	for _, r := range readings {
		sum.KWh += r.KWh
		sum.MaxAmps = math.Max(sum.MaxAmps, r.Amps)
	}
	sum.KWh = domain.RoundKWh(sum.KWh)
	sum.Complete = !dayEnd.After(s.clock.Now()) && sum.Readings == sum.Expected
	return PowerDayView{Date: dayStart, Readings: readings, Summary: sum}, nil
}

// slotsIn counts the five-minute slots between two instants, so a 23 or 25 hour
// day (never in Lagos, but cheap to be right) is not taken to be 288.
func (s *RegistryService) slotsIn(from, to time.Time) int {
	return int(to.Sub(from) / domain.PowerSlot)
}
