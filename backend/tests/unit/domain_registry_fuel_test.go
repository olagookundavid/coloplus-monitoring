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

// An outage that spans midnight is split at midnight: each day counts the minutes
// that fall in it, the restoration shows in the day it happened, and a value
// carries across midnight with no entry of its own on the new day.
func TestRegistryFigures_AnOutageAcrossMidnightIsSplitAndNothingIsInvented(t *testing.T) {
	day1 := time.Date(2026, 11, 3, 0, 0, 0, 0, lagos)
	day2, day3 := day1.AddDate(0, 0, 1), day1.AddDate(0, 0, 2)
	down := regEvent(domain.TrackStatus, domain.StatusDown, day1.Add(23*time.Hour))
	up := regEvent(domain.TrackStatus, domain.StatusUp, day2.Add(time.Hour))
	events := []domain.RegistryEvent{down, up}

	f1 := domain.RegistryDayFigures(events, day1, day2)
	if f1.DowntimeMinutes != 60 || f1.Outages != 1 || f1.OpenOutages != 1 || f1.RestoredOutages != 0 || f1.MTTRMinutes != nil || f1.AssumedMinutes != 23*60 {
		t.Fatalf("day 1 = %+v (the outage is still open at midnight, so no MTTR yet; 23 h before it were never entered)", f1)
	}
	f2 := domain.RegistryDayFigures(events, day2, day3)
	// Day 2 holds 60 minutes of the outage, but its restoration counts the whole
	// outage: 23:00 to 01:00 is 120 minutes to restore.
	if f2.DowntimeMinutes != 60 || f2.Outages != 1 || f2.RestoredOutages != 1 || f2.OpenOutages != 0 || f2.MTTRMinutes == nil || *f2.MTTRMinutes != 120 {
		t.Fatalf("day 2 = %+v", f2)
	}
	// After the UP there is no entry for the rest of day 2, and none at all on day 3:
	// day 3 is all assumed, never confirmed.
	f3 := domain.RegistryDayFigures(events, day3, day3.AddDate(0, 0, 1))
	if f3.DowntimeMinutes != 0 || f3.AssumedMinutes != 24*60 || *f3.AvailabilityPercent != 100 {
		t.Fatalf("day 3 = %+v", f3)
	}

	// Pending, rejected and voided entries count for nothing.
	for _, st := range []domain.EventState{domain.EventPending, domain.EventRejected, domain.EventVoided} {
		d := down
		d.State = st
		if f := domain.RegistryDayFigures([]domain.RegistryEvent{d}, day1, day2); f.DowntimeMinutes != 0 {
			t.Fatalf("a %s entry counted: %+v", st, f)
		}
	}

	// An entry must change the track and must not make the next entry pointless.
	if msg := domain.ConflictWith(events, domain.TrackStatus, domain.StatusDown, day1.Add(23*time.Hour+30*time.Minute), lagos); msg == "" {
		t.Fatal("marking DOWN while already DOWN must be refused")
	}
	if msg := domain.ConflictWith(events, domain.TrackStatus, domain.StatusUp, day1.Add(10*time.Hour), lagos); msg == "" {
		t.Fatal("marking UP when already UP must be refused")
	}
	if msg := domain.ConflictWith(events, domain.TrackStatus, domain.StatusDown, day1.Add(22*time.Hour), lagos); msg == "" {
		t.Fatal("a DOWN earlier than the existing DOWN would make it pointless and must be refused")
	}
	if msg := domain.ConflictWith(events, domain.TrackStatus, domain.StatusUp, day2.Add(2*time.Hour), lagos); msg == "" {
		t.Fatal("an UP after the UP must be refused")
	}
	if msg := domain.ConflictWith(events, domain.TrackStatus, domain.StatusDown, day2.Add(3*time.Hour), lagos); msg != "" {
		t.Fatalf("a fresh DOWN after the UP is fine: %s", msg)
	}

	// The hourly cells split at the real minute, and hours that have not happened are empty.
	cells := domain.RegistryHours([]domain.RegistryEvent{
		regEvent(domain.TrackStatus, domain.StatusDown, day2.Add(30*time.Minute)),
	}, day2, day2.Add(3*time.Hour))
	if cells[0].Status != "mixed" || cells[0].DownMinutes != 30 || cells[1].Status != domain.StatusDown || cells[3].Status != "" {
		t.Fatalf("cells = %+v", cells[:4])
	}
}
