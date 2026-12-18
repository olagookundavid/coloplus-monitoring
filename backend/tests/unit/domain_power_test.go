package unit

import (
	"testing"
	"time"

	"coloplus-backend/internal/domain"
)

func siteWith(sources ...domain.PowerSource) domain.Site { return domain.Site{PowerSources: sources} }

// The power mode is read from the generator and grid tracks, and a mode written
// back reads as itself, so the mode and the tracks can never disagree.
func TestPowerMode_ReadsFromTheTwoTracksAndRoundTrips(t *testing.T) {
	site := siteWith(domain.SourceGrid, domain.SourceGenerator, domain.SourceBattery)
	for _, m := range site.PowerModesFor() {
		got, ok := site.DerivePowerMode(m.Generator, m.Grid)
		if !ok || got.Code != m.Code {
			t.Errorf("%s written as generator %s, grid %s reads back as %q", m.Code, m.Generator, m.Grid, got.Code)
		}
	}
	// Both off is battery only for a site that has one; otherwise unknown.
	if _, ok := siteWith(domain.SourceGrid, domain.SourceGenerator).DerivePowerMode(domain.GeneratorStopped, domain.GridOff); ok {
		t.Error("both off without a battery should be unknown")
	}
	// A running generator is the mode even while the grid is still on.
	if got, _ := site.DerivePowerMode(domain.GeneratorRunning, domain.GridOn); got.Code != domain.SourceGenerator {
		t.Errorf("generator running with the grid on = %q", got.Code)
	}
}

// Only the installed sources the registry understands are offered, in display
// order; solar and building supply stay site facts until they are taught.
func TestPowerModesFor_AreTheInstalledSourcesTheRegistryUnderstands(t *testing.T) {
	got := siteWith(domain.SourceSolar, domain.SourceGenerator, domain.SourceBuildingSupply, domain.SourceGrid).PowerModesFor()
	if len(got) != 2 || got[0].Code != domain.SourceGrid || got[1].Code != domain.SourceGenerator {
		t.Fatalf("modes = %v", got)
	}
}

// The time share is read from the two tracks together: a generator running
// from 06:00 to 10:00 is Generator for those four hours whatever the grid
// says, and Grid for the rest of the day (the default -- nothing entered).
func TestPowerModeMinutes_SplitsTheDayBetweenTheTracksAndIgnoresGridWhileTheGeneratorRuns(t *testing.T) {
	site := siteWith(domain.SourceGrid, domain.SourceGenerator, domain.SourceBattery)
	loc := time.FixedZone("WAT", 3600)
	day := time.Date(2026, 12, 1, 0, 0, 0, 0, loc)
	at := func(h int) time.Time { return day.Add(time.Duration(h) * time.Hour) }
	events := []domain.RegistryEvent{
		regEvent(domain.TrackGenerator, domain.GeneratorRunning, at(6)),
		regEvent(domain.TrackGenerator, domain.GeneratorStopped, at(10)),
	}
	got := domain.PowerModeMinutes(events, site, day, day.Add(24*time.Hour))
	if got[domain.SourceGenerator] != 240 {
		t.Errorf("generator minutes = %d, want 240", got[domain.SourceGenerator])
	}
	if got[domain.SourceGrid] != 1440-240 {
		t.Errorf("grid minutes = %d, want %d", got[domain.SourceGrid], 1440-240)
	}
	if got[domain.SourceBattery] != 0 {
		t.Errorf("battery minutes = %d, want 0", got[domain.SourceBattery])
	}
}

// A site with no entry anywhere in the window is one long gap, the width of
// the window itself.
func TestLongestGapHours_FindsTheWidestStretchWithNoEntry(t *testing.T) {
	loc := time.FixedZone("WAT", 3600)
	day := time.Date(2026, 12, 1, 0, 0, 0, 0, loc)
	at := func(h int) time.Time { return day.Add(time.Duration(h) * time.Hour) }
	end := day.Add(24 * time.Hour)

	events := []domain.RegistryEvent{
		regEvent(domain.TrackStatus, domain.StatusDown, at(2)),
		regEvent(domain.TrackStatus, domain.StatusUp, at(5)),
	}
	if got := domain.LongestGapHours(events, day, end); got != 19 {
		t.Errorf("longest gap = %v, want 19 (05:00 to midnight)", got)
	}
	if got := domain.LongestGapHours(nil, day, end); got != 24 {
		t.Errorf("no entries at all: gap = %v, want 24", got)
	}
}
