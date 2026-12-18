package domain

import (
	"sort"
	"time"
)

// A site's power mode is what is running it right now (DECISIONS 089). It is
// not stored: the registry keeps two tracks, the generator and the grid, and the
// mode is read from them. Changing the mode writes the track entries that
// differ, so every figure (generator hours, fuel, the day view) still comes from
// those two tracks and cannot disagree with the mode.
//
// The sources a site can run on are the ones set when the site is set up (its
// installed power sources, Site.PowerSources); this file says which of them the
// registry understands as a mode and what each means. It is the one place to
// teach it a new one: a line in powerModes. A source with no line here (solar,
// building supply) stays a site fact and is not offered as a mode, because it
// cannot be read from the generator and grid alone.

// PowerMode is one thing that can be running a site: its words and the generator
// and grid values it implies.
type PowerMode struct {
	Code      PowerSource
	Label     string
	Generator string
	Grid      string
}

// powerModes is the list in display order.
var powerModes = []PowerMode{
	{Code: SourceGrid, Label: "Grid", Generator: GeneratorStopped, Grid: GridOn},
	{Code: SourceGenerator, Label: "Generator", Generator: GeneratorRunning, Grid: GridOff},
	{Code: SourceBattery, Label: "Battery", Generator: GeneratorStopped, Grid: GridOff},
}

// PowerModeByCode finds a mode; false for a source the registry cannot read as one.
func PowerModeByCode(code PowerSource) (PowerMode, bool) {
	for _, m := range powerModes {
		if m.Code == code {
			return m, true
		}
	}
	return PowerMode{}, false
}

// PowerModesFor lists the modes a site can run on: its installed power sources
// that the registry understands, in display order.
func (s Site) PowerModesFor() []PowerMode {
	var out []PowerMode
	for _, m := range powerModes {
		if s.HasSource(m.Code) {
			out = append(out, m)
		}
	}
	return out
}

// DerivePowerMode reads the mode from the generator and grid. A running
// generator is the mode whatever the grid says (the changeover moment); with
// the generator stopped the grid decides; with both off the site is on battery,
// if it has one. The second result is false when the registry cannot tell.
func (s Site) DerivePowerMode(generator, grid string) (PowerMode, bool) {
	switch {
	case generator == GeneratorRunning:
		return PowerModeByCode(SourceGenerator)
	case grid == GridOn:
		return PowerModeByCode(SourceGrid)
	case s.HasSource(SourceBattery):
		return PowerModeByCode(SourceBattery)
	}
	return PowerMode{}, false
}

// PowerModeMinutes adds up, in whole minutes, how long each power mode ran
// inside [from, to), read from the generator and grid tracks together, the
// same way a live mode is (DerivePowerMode): a mode is never stored on its
// own, so the time share has to be worked out from the two tracks' spans. A
// stretch the registry cannot read as any mode (both off, no battery) is left
// out of the result, never guessed.
func PowerModeMinutes(events []RegistryEvent, site Site, from, to time.Time) map[PowerSource]int {
	out := map[PowerSource]int{}
	if !to.After(from) {
		return out
	}
	gen := RegistrySpans(events, TrackGenerator, from, to)
	grid := RegistrySpans(events, TrackGrid, from, to)

	// Every point either track changes, plus the window's own ends, cuts the
	// window into stretches where both tracks hold one value throughout.
	seen := map[int64]struct{}{from.Unix(): {}, to.Unix(): {}}
	addCuts := func(spans []RegistrySpan) {
		for _, s := range spans {
			seen[s.From.Unix()] = struct{}{}
			seen[s.To.Unix()] = struct{}{}
		}
	}
	addCuts(gen)
	addCuts(grid)
	points := make([]time.Time, 0, len(seen))
	for u := range seen {
		points = append(points, time.Unix(u, 0).UTC())
	}
	sort.Slice(points, func(i, j int) bool { return points[i].Before(points[j]) })

	valueAt := func(spans []RegistrySpan, t time.Time) string {
		for _, s := range spans {
			if !t.Before(s.From) && t.Before(s.To) {
				return s.Value
			}
		}
		return ""
	}
	for i := 0; i+1 < len(points); i++ {
		start, end := points[i], points[i+1]
		if !end.After(start) {
			continue
		}
		if mode, ok := site.DerivePowerMode(valueAt(gen, start), valueAt(grid, start)); ok {
			out[mode.Code] += int(end.Sub(start) / time.Minute)
		}
	}
	return out
}
