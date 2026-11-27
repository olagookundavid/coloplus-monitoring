package services

import (
	"context"
	"time"

	"coloplus-backend/internal/domain"
	"coloplus-backend/internal/ports"
)

// fuelLookbackDays bounds how far back generator hours are read.
const fuelLookbackDays = 400

// fuelHours reads the approved generator hours for the given sites, from the
// day of each one's first live entry (bounded) to today. A day with no approved
// report is absent, which the estimate treats as unknown rather than zero.
func fuelHours(ctx context.Context, reports ports.ReportRepository, entries map[string][]domain.FuelEntry, now time.Time, loc *time.Location) (map[string]map[string]*float64, error) {
	toDay := func(t time.Time) time.Time {
		y, m, d := t.In(loc).Date()
		return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	}
	today := toDay(now)
	bound := today.AddDate(0, 0, -fuelLookbackDays)
	from := today
	ids := make([]string, 0, len(entries))
	for id, es := range entries {
		ids = append(ids, id)
		for _, e := range es {
			if d := toDay(e.OccurredAt); d.Before(from) {
				from = d
			}
		}
	}
	if from.Before(bound) {
		from = bound
	}
	raw, err := reports.GeneratorHoursByDay(ctx, ids, from, today)
	if err != nil {
		return nil, err
	}
	out := make(map[string]map[string]*float64, len(raw))
	for site, days := range raw {
		m := make(map[string]*float64, len(days))
		for day, h := range days {
			h := h
			m[day] = &h
		}
		out[site] = m
	}
	return out, nil
}

// siteFuel is one site's estimate and the entry that opened the present
// episode: the most recently recorded one, so any new entry starts afresh.
type siteFuel struct {
	Estimate    domain.FuelEstimate
	LastEntryID string
	// ThresholdLitres is the site's own low-fuel level, nil when none is set.
	ThresholdLitres *float64
}

// fuelEstimates works out the tank estimate for many sites with two queries,
// for the sites that have an agreed rate and at least one live entry. Sites
// without are left out: there is nothing to say about them.
func fuelEstimates(
	ctx context.Context, fuel ports.FuelRepository, reports ports.ReportRepository, reg ports.RegistryRepository,
	sites []domain.Site, now time.Time, loc *time.Location,
) (map[string]siteFuel, error) {
	ids := make([]string, 0, len(sites))
	bySite := make(map[string]domain.Site, len(sites))
	for _, s := range sites {
		if s.ConsumptionLPH != nil {
			ids = append(ids, s.ID)
			bySite[s.ID] = s
		}
	}
	entries, err := fuel.ListLive(ctx, ids)
	if err != nil {
		return nil, err
	}
	if len(entries) == 0 {
		return map[string]siteFuel{}, nil
	}
	hours, err := fuelHours(ctx, reports, entries, now, loc)
	if err != nil {
		return nil, err
	}
	// Sites whose generator is kept in the uptime registry are worked out from
	// its running minutes instead of the hours on approved reports.
	ops, events, err := registryFuelFeed(ctx, reg, entries, now)
	if err != nil {
		return nil, err
	}
	out := make(map[string]siteFuel, len(entries))
	for id, es := range entries {
		last := es[0]
		for _, e := range es {
			if e.CreatedAt.After(last.CreatedAt) {
				last = e
			}
		}
		sf := siteFuel{LastEntryID: last.ID, ThresholdLitres: ops[id].FuelThresholdLitres}
		if _, onRegistry := events[id]; onRegistry {
			sf.Estimate = domain.EstimateFuelFromRegistry(bySite[id], es, events[id], now, ops[id].RegistryStartedOn, hours[id], loc)
		} else {
			sf.Estimate = domain.EstimateFuel(bySite[id], es, hours[id], now, loc)
		}
		out[id] = sf
	}
	return out, nil
}

// registryFuelFeed returns, for the sites that have a registry start date, their
// operating values and generator entries (an entry, even an empty list, marks the
// site as on the registry). Nil when there is no registry.
func registryFuelFeed(ctx context.Context, reg ports.RegistryRepository, entries map[string][]domain.FuelEntry, now time.Time) (map[string]domain.SiteOperations, map[string][]domain.RegistryEvent, error) {
	if reg == nil || len(entries) == 0 {
		return nil, nil, nil
	}
	ids := make([]string, 0, len(entries))
	for id := range entries {
		ids = append(ids, id)
	}
	ops, err := reg.Operations(ctx, ids)
	if err != nil {
		return nil, nil, err
	}
	var onRegistry []string
	since := now
	for id, o := range ops {
		if o.RegistryStartedOn == nil {
			continue
		}
		onRegistry = append(onRegistry, id)
		for _, e := range entries[id] {
			if e.OccurredAt.Before(since) {
				since = e.OccurredAt
			}
		}
	}
	events := map[string][]domain.RegistryEvent{}
	if len(onRegistry) == 0 {
		return ops, events, nil
	}
	if bound := now.AddDate(0, 0, -fuelLookbackDays); since.Before(bound) {
		since = bound
	}
	all, err := reg.ActiveEvents(ctx, onRegistry, since)
	if err != nil {
		return nil, nil, err
	}
	for _, id := range onRegistry {
		events[id] = nil
	}
	for _, e := range all {
		if e.Track == domain.TrackGenerator {
			events[e.SiteID] = append(events[e.SiteID], e)
		}
	}
	return ops, events, nil
}
