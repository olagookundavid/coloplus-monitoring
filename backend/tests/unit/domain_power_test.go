package unit

import (
	"testing"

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
