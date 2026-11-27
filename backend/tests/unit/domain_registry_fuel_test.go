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
	got := domain.EstimateFuelFromRegistry(site, entries, events, asOf)
	if !got.Available || *got.Litres != 475 || got.HoursRun != 2.5 || !got.FromRegistry {
		t.Fatalf("down with the generator running 2.5 h: %+v", got)
	}

	// The site is down for the rest of the day but the generator is stopped: no more use.
	// Nothing is entered about the generator at all: nothing is counted.
	got = domain.EstimateFuelFromRegistry(site, entries, []domain.RegistryEvent{
		regEvent(domain.TrackStatus, domain.StatusDown, fuelAt(4, 9)),
	}, asOf)
	if *got.Litres != 500 {
		t.Fatalf("a DOWN site with the generator never entered burns nothing on record, got %v", *got.Litres)
	}

	// A delivery adds to the level and use is counted on either side of it, by the minute.
	entries = append(entries, domain.FuelEntry{Kind: domain.FuelDelivery, Litres: 100, OccurredAt: fuelAt(4, 10)})
	got = domain.EstimateFuelFromRegistry(site, entries, []domain.RegistryEvent{
		regEvent(domain.TrackGenerator, domain.GeneratorRunning, fuelAt(4, 9)),
	}, asOf)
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
