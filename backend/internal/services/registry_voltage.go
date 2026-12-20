package services

import (
	"context"
	"math"
	"math/rand/v2"
	"time"

	"coloplus-backend/internal/domain"
)

// voltageCatchUpHours is how many finished hours a run fills in if it missed
// some, for example after a restart. Older gaps stay empty: a reading is made up
// for the hour it stands for, not long afterwards.
const voltageCatchUpHours = 3

// GenerateVoltage makes up the simulated hourly readings (decision 079). For each
// site on the registry with a voltage range set, every finished hour in which the
// site was up for the whole hour gets one random reading inside that range; an
// hour with any downtime gets none, because there was no supply to read. The
// range is stored with the reading. It returns how many readings it saved.
func (s *RegistryService) GenerateVoltage(ctx context.Context) (int, error) {
	now := s.clock.Now()
	sites, err := listAllActiveSites(ctx, s.sites)
	if err != nil {
		return 0, err
	}
	ids := make([]string, len(sites))
	for i, site := range sites {
		ids[i] = site.ID
	}
	ops, err := s.repo.Operations(ctx, ids)
	if err != nil {
		return 0, err
	}
	hourEnd := now.Truncate(time.Hour)
	events, err := s.repo.ActiveEvents(ctx, ids, hourEnd.Add(-(voltageCatchUpHours+1)*time.Hour))
	if err != nil {
		return 0, err
	}
	bySite := groupBySite(events)
	draw := s.random
	if draw == nil {
		draw = rand.Float64
	}

	var readings []domain.VoltageReading
	for _, site := range sites {
		o, ok := ops[site.ID]
		if !ok {
			continue
		}
		readings = append(readings, voltageForHours(site.ID, o, bySite[site.ID], hourEnd, voltageCatchUpHours, draw)...)
	}
	if len(readings) == 0 {
		return 0, nil
	}
	return s.repo.SaveVoltage(ctx, readings)
}

// voltageForHours makes a reading for each of the last `hours` finished hours
// before hourEnd in which the site was up for the whole hour, inside its range,
// never before the day the site joined the registry.
func voltageForHours(siteID string, o domain.SiteOperations, events []domain.RegistryEvent, hourEnd time.Time, hours int, draw func() float64) []domain.VoltageReading {
	if o.VoltageMin == nil || o.VoltageMax == nil {
		return nil
	}
	// A site with no registry start date is still read (DECISIONS 099): a live
	// site must not go quiet because nobody has made an entry yet.
	var started time.Time
	if o.RegistryStartedOn != nil {
		started = time.Date(o.RegistryStartedOn.Year(), o.RegistryStartedOn.Month(), o.RegistryStartedOn.Day(), 0, 0, 0, 0, hourEnd.Location())
	}
	lo, hi := *o.VoltageMin, *o.VoltageMax
	var out []domain.VoltageReading
	for back := 1; back <= hours; back++ {
		hs := hourEnd.Add(-time.Duration(back) * time.Hour)
		if (!started.IsZero() && hs.Before(started)) || hourWasDown(events, hs, hs.Add(time.Hour)) {
			continue
		}
		out = append(out, domain.VoltageReading{SiteID: siteID, HourStart: hs, Volts: drawVolts(lo, hi, draw), RangeMin: lo, RangeMax: hi})
	}
	return out
}

// drawVolts makes one reading inside [lo, hi], to one decimal.
func drawVolts(lo, hi float64, draw func() float64) float64 {
	v := math.Round((lo+draw()*(hi-lo))*10) / 10
	return math.Min(math.Max(v, lo), hi)
}

// voltageBackfillHours is how far back a site's missing readings are filled in
// when its voltage range is saved: 31 days.
const voltageBackfillHours = 31 * 24

// BackfillVoltage fills every hour without a reading since the site joined the
// registry (at most 31 days), so setting a range shows readings for the days
// already recorded and not only from the next hour. An hour that already has a
// reading keeps it, so saving the range again changes nothing in the past.
func (s *RegistryService) BackfillVoltage(ctx context.Context, siteID string) (int, error) {
	ops, err := s.repo.Operations(ctx, []string{siteID})
	if err != nil {
		return 0, err
	}
	o, ok := ops[siteID]
	if !ok || o.RegistryStartedOn == nil || o.VoltageMin == nil || o.VoltageMax == nil {
		return 0, nil
	}
	hourEnd := s.clock.Now().Truncate(time.Hour)
	events, err := s.repo.ActiveEvents(ctx, []string{siteID}, hourEnd.Add(-(voltageBackfillHours+1)*time.Hour))
	if err != nil {
		return 0, err
	}
	draw := s.random
	if draw == nil {
		draw = rand.Float64
	}
	readings := voltageForHours(siteID, o, events, hourEnd, voltageBackfillHours, draw)
	if len(readings) == 0 {
		return 0, nil
	}
	return s.repo.SaveVoltage(ctx, readings)
}

// hourWasDown reports whether the site was down at any time in [from, to).
func hourWasDown(events []domain.RegistryEvent, from, to time.Time) bool {
	for _, sp := range domain.RegistrySpans(events, domain.TrackStatus, from, to) {
		if sp.Value == domain.StatusDown && sp.To.After(sp.From) {
			return true
		}
	}
	return false
}

// dayVoltage lays a day's readings out hour by hour; nil where there is none.
func (s *RegistryService) dayVoltage(readings map[time.Time]float64, dayStart time.Time) []*float64 {
	out := make([]*float64, 24)
	for h := 0; h < 24; h++ {
		if v, ok := readings[dayStart.Add(time.Duration(h)*time.Hour).UTC()]; ok {
			v := v
			out[h] = &v
		}
	}
	return out
}
