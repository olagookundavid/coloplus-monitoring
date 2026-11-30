package domain

import (
	"sort"
	"time"
)

// IntervalsFromRegistry works out a closed day's report intervals from the uptime
// registry's entries (decisions 077 and 083). dayStart is local midnight and
// windowEnd the end of the day; both are whole minutes.
//
// A moment the registry says DOWN is an outage. A moment it says UP is served,
// from the generator while the generator was running, otherwise from the grid
// while the grid was on, otherwise from the site's first other installed source
// (battery, solar, building supply), and failing all of those from whichever
// source is installed first. A source the site does not have is never named, so
// the intervals pass the same validation as typed ones.
//
// Nobody checks a closed day, so only what someone entered is observed. Up time
// before the day's first status entry was never entered (the site is up by
// default, or an earlier day's entry is simply still holding), so it is left out
// of the intervals: it stays assumed, never confirmed, exactly as the day view
// and RegistryDayFigures count it. A site that was down when the day began is
// down from midnight, because an earlier entry said so. Entries are cut to whole
// minutes, so intervals never overlap and never leave the day.
func IntervalsFromRegistry(site Site, events []RegistryEvent, dayStart, windowEnd time.Time) []PowerInterval {
	windowEnd = windowEnd.Truncate(time.Minute)
	if !windowEnd.After(dayStart) {
		return nil
	}
	cuts := map[time.Time]bool{dayStart: true}
	var firstStatus *time.Time
	for _, e := range events {
		if !e.Counts() {
			continue
		}
		at := e.OccurredAt.Truncate(time.Minute)
		if at.After(dayStart) && at.Before(windowEnd) {
			cuts[at] = true
		}
		if e.Track == TrackStatus && !at.Before(dayStart) && at.Before(windowEnd) && (firstStatus == nil || at.Before(*firstStatus)) {
			t := at
			firstStatus = &t
		}
	}
	points := make([]time.Time, 0, len(cuts)+1)
	for t := range cuts {
		points = append(points, t)
	}
	sort.Slice(points, func(i, j int) bool { return points[i].Before(points[j]) })
	points = append(points, windowEnd)

	var out []PowerInterval
	for i := 0; i+1 < len(points); i++ {
		from, to := points[i], points[i+1]
		// Read the entries as they stood at the end of the first minute, so an
		// entry made part way through that minute counts for it.
		at := from.Add(time.Minute - time.Nanosecond)
		down := StateAt(events, TrackStatus, at).Value == StatusDown
		if !down && (firstStatus == nil || from.Before(*firstStatus)) {
			continue // up time nobody entered: assumed
		}
		iv := PowerInterval{Start: from, End: to, Basis: BasisObserved}
		if down {
			iv.State = StateOutage
		} else {
			iv.State = StateServed
			iv.Source = servedSource(site,
				StateAt(events, TrackGenerator, at).Value == GeneratorRunning,
				StateAt(events, TrackGrid, at).Value == GridOn)
		}
		if n := len(out); n > 0 && out[n-1].State == iv.State && out[n-1].Source == iv.Source && out[n-1].End.Equal(iv.Start) {
			out[n-1].End = iv.End
			continue
		}
		out = append(out, iv)
	}
	return out
}

// SameIntervals reports whether two interval lists say exactly the same thing,
// state, source and minute for minute.
func SameIntervals(a, b []PowerInterval) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if !a[i].Start.Equal(b[i].Start) || !a[i].End.Equal(b[i].End) ||
			a[i].State != b[i].State || a[i].Source != b[i].Source || a[i].Basis != b[i].Basis {
			return false
		}
	}
	return true
}

// DayCarry says how a day relates to its neighbours: what was already going when
// it began and what is still going when it ends. The registry holds a value
// until the next entry, so a site that is down at midnight is down on both days.
type DayCarry struct {
	// OpenedDownSince is when the DOWN that was already holding at midnight began
	// (an earlier day); nil when the day did not open down.
	OpenedDownSince *time.Time
	// OpenedDownEntry is the entry that set it.
	OpenedDownEntry *RegistryEvent
	// EndsDown is set when the site is still down as the day closes.
	EndsDown      bool
	EndsDownEntry *RegistryEvent
	// GeneratorOpened and GeneratorEnds say the generator was running at midnight
	// at the start and at the end of the day.
	GeneratorOpened, GeneratorEnds bool
}

// CarryOver reads a day's edges from the entries. dayStart and dayEnd are local
// midnights.
func CarryOver(events []RegistryEvent, dayStart, dayEnd time.Time) DayCarry {
	var c DayCarry
	if st := StateAt(events, TrackStatus, dayStart); st.Value == StatusDown && st.Event != nil && st.Event.OccurredAt.Before(dayStart) {
		since := st.Event.OccurredAt
		c.OpenedDownSince, c.OpenedDownEntry = &since, st.Event
	}
	if st := StateAt(events, TrackStatus, dayEnd.Add(-time.Nanosecond)); st.Value == StatusDown {
		c.EndsDown, c.EndsDownEntry = true, st.Event
	}
	c.GeneratorOpened = StateAt(events, TrackGenerator, dayStart).Value == GeneratorRunning &&
		StateAt(events, TrackGenerator, dayStart).Event != nil
	c.GeneratorEnds = StateAt(events, TrackGenerator, dayEnd.Add(-time.Nanosecond)).Value == GeneratorRunning
	return c
}

func servedSource(site Site, generatorRunning, gridOn bool) PowerSource {
	switch {
	case generatorRunning && site.HasSource(SourceGenerator):
		return SourceGenerator
	case gridOn && site.HasSource(SourceGrid):
		return SourceGrid
	}
	for _, s := range site.PowerSources {
		if s != SourceGrid && s != SourceGenerator {
			return s
		}
	}
	if len(site.PowerSources) > 0 {
		return site.PowerSources[0]
	}
	return SourceGrid
}

// OutageCoverage is the set of minutes an interval list records as outage, as
// whole-minute offsets from dayStart, so two interval lists can be compared.
func OutageCoverage(ivs []PowerInterval, dayStart time.Time) map[int]bool {
	out := map[int]bool{}
	for _, iv := range ivs {
		if iv.State != StateOutage || iv.Basis != BasisObserved {
			continue
		}
		for t := iv.Start; t.Before(iv.End); t = t.Add(time.Minute) {
			out[int(t.Sub(dayStart)/time.Minute)] = true
		}
	}
	return out
}

// SameOutage reports whether two interval lists record exactly the same outage
// minutes.
func SameOutage(a, b []PowerInterval, dayStart time.Time) bool {
	ca, cb := OutageCoverage(a, dayStart), OutageCoverage(b, dayStart)
	if len(ca) != len(cb) {
		return false
	}
	for m := range ca {
		if !cb[m] {
			return false
		}
	}
	return true
}
