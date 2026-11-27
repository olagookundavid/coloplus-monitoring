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
		if !ok || o.RegistryStartedOn == nil || o.VoltageMin == nil || o.VoltageMax == nil {
			continue
		}
		started := time.Date(o.RegistryStartedOn.Year(), o.RegistryStartedOn.Month(), o.RegistryStartedOn.Day(), 0, 0, 0, 0, s.loc)
		for back := 1; back <= voltageCatchUpHours; back++ {
			hs := hourEnd.Add(-time.Duration(back) * time.Hour)
			if hs.Before(started) || hourWasDown(bySite[site.ID], hs, hs.Add(time.Hour)) {
				continue
			}
			lo, hi := *o.VoltageMin, *o.VoltageMax
			v := math.Round((lo+draw()*(hi-lo))*10) / 10
			v = math.Min(math.Max(v, lo), hi)
			readings = append(readings, domain.VoltageReading{SiteID: site.ID, HourStart: hs, Volts: v, RangeMin: lo, RangeMax: hi})
		}
	}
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
