package unit

import (
	"testing"
	"time"

	"coloplus-backend/internal/domain"
)

func regEvent(track domain.RegistryTrack, value string, at time.Time) domain.RegistryEvent {
	return domain.RegistryEvent{Track: track, Value: value, OccurredAt: at, EnteredAt: at, State: domain.EventActive}
}

// Fuel use follows the generator's running state, never the site's up or down
// status (decision 078): a generator left running behind a failed rectifier keeps
// burning fuel while the site is DOWN, and a site that is UP on the grid burns none.
func TestEstimateFuelFromRegistry_FollowsTheGeneratorNotTheSiteStatus(t *testing.T) {
	site := fuelSite(10) // 10 litres per running hour
	entries := []domain.FuelEntry{{Kind: domain.FuelReading, Litres: 500, OccurredAt: fuelAt(4, 8)}}
	asOf := fuelAt(4, 14)

	// Site DOWN from 09:00 and generator running from 09:00 to 11:30: 2.5 hours burned.
	events := []domain.RegistryEvent{
		regEvent(domain.TrackStatus, domain.StatusDown, fuelAt(4, 9)),
		regEvent(domain.TrackGenerator, domain.GeneratorRunning, fuelAt(4, 9)),
		regEvent(domain.TrackGenerator, domain.GeneratorStopped, fuelAt(4, 11).Add(30*time.Minute)),
	}
	got := domain.EstimateFuelFromRegistry(site, entries, events, asOf, nil, nil, lagos)
	if !got.Available || *got.Litres != 475 || got.HoursRun != 2.5 || !got.FromRegistry {
		t.Fatalf("down with the generator running 2.5 h: %+v", got)
	}

	// The site is down for the rest of the day but the generator is stopped: no more use.
	// Nothing is entered about the generator at all: nothing is counted.
	got = domain.EstimateFuelFromRegistry(site, entries, []domain.RegistryEvent{
		regEvent(domain.TrackStatus, domain.StatusDown, fuelAt(4, 9)),
	}, asOf, nil, nil, lagos)
	if *got.Litres != 500 {
		t.Fatalf("a DOWN site with the generator never entered burns nothing on record, got %v", *got.Litres)
	}

	// A delivery adds to the level and use is counted on either side of it, by the minute.
	entries = append(entries, domain.FuelEntry{Kind: domain.FuelDelivery, Litres: 100, OccurredAt: fuelAt(4, 10)})
	got = domain.EstimateFuelFromRegistry(site, entries, []domain.RegistryEvent{
		regEvent(domain.TrackGenerator, domain.GeneratorRunning, fuelAt(4, 9)),
	}, asOf, nil, nil, lagos)
	// 08:00 reading 500, 1 h burned to 09:00? generator starts 09:00: 1 h to 10:00 (-10), +100, 4 h to 14:00 (-40).
	if *got.Litres != 550 {
		t.Fatalf("level with a delivery in the middle = %v, want 550", *got.Litres)
	}

	// The site's own threshold decides low; without one the older run-time rule does.
	threshold := 600.0
	if !got.LowAgainst(&threshold, 24) {
		t.Fatal("550 L is at or under a 600 L threshold")
	}
	if got.LowAgainst(nil, 1) {
		t.Fatal("55 hours of running left is not low against a 1 hour rule")
	}
}

// Before a site joined the registry its fuel use still comes from the generator
// hours on approved reports (decision 078); a day with none is unknown, so the
// level is an upper bound and says so.
func TestEstimateFuelFromRegistry_UsesReportHoursBeforeTheRegistryStarted(t *testing.T) {
	site := fuelSite(10)
	entries := []domain.FuelEntry{{Kind: domain.FuelReading, Litres: 1000, OccurredAt: fuelAt(1, 0)}}
	started := time.Date(2026, 11, 4, 0, 0, 0, 0, time.UTC)
	// Day 1: 5 h on the report; day 2: 3 h; day 3: no approved report. Registry from day 4: 1 h running.
	reportHours := hours(map[string]float64{"2026-11-01": 5, "2026-11-02": 3})
	events := []domain.RegistryEvent{
		regEvent(domain.TrackGenerator, domain.GeneratorRunning, fuelAt(4, 8)),
		regEvent(domain.TrackGenerator, domain.GeneratorStopped, fuelAt(4, 9)),
	}
	got := domain.EstimateFuelFromRegistry(site, entries, events, fuelAt(4, 12), &started, reportHours, lagos)
	if *got.Litres != 1000-50-30-10 || got.UnreportedDays != 1 || !got.Provisional {
		t.Fatalf("level = %v, unreported days = %d, provisional = %v; want 910, 1, true", *got.Litres, got.UnreportedDays, got.Provisional)
	}
}

// A customer's approved past day is drawn from what the report says: reported
// time is confirmed (served up, outage down) and the time it does not cover is
// assumed, never shown as confirmed.
func TestReportDay_UnreportedTimeIsAssumedReportedTimeIsNot(t *testing.T) {
	day := time.Date(2026, 11, 3, 0, 0, 0, 0, lagos)
	at := func(h, m int) time.Time { return day.Add(time.Duration(h)*time.Hour + time.Duration(m)*time.Minute) }
	spans, hrs, f := domain.ReportDay([]domain.PowerInterval{
		{Start: at(0, 0), End: at(11, 30), State: domain.StateServed, Source: domain.SourceGrid, Basis: domain.BasisObserved},
		{Start: at(11, 30), End: at(12, 0), State: domain.StateOutage, Basis: domain.BasisObserved},
		{Start: at(12, 0), End: at(23, 30), State: domain.StateServed, Source: domain.SourceGenerator, Basis: domain.BasisObserved},
	}, day, day.Add(24*time.Hour))
	if f.DowntimeMinutes != 30 || f.Outages != 1 || f.AssumedMinutes != 30 {
		t.Fatalf("figures = %+v", f)
	}
	last := spans[len(spans)-1]
	if !last.Assumed || last.Value != domain.StatusUp || spans[0].Assumed {
		t.Fatalf("spans = %+v", spans)
	}
	if hrs[11].Status != "mixed" || hrs[11].DownMinutes != 30 {
		t.Fatalf("hour 11 = %+v", hrs[11])
	}
}
