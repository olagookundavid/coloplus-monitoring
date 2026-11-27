package domain

import (
	"sort"
	"time"
)

// IntervalsFromRegistry works out a reporting day's report intervals from the
// uptime registry's entries (decision 077). dayStart is local midnight and
// windowEnd the end of the day, or the current minute while the day is still
// going; both are whole minutes.
//
// A moment the registry says DOWN is an outage. A moment it says UP is served,
// from the generator while the generator was running, otherwise from the grid
// while the grid was on, otherwise from the site's first other installed source
// (battery, solar, building supply), and failing all of those from whichever
// source is installed first. A source the site does not have is never named, so
// the intervals pass the same validation as typed ones. Every interval is
// observed: the reporter checking and submitting the draft is what confirms the
// day, as with a day-level report typed by hand. Entries are cut to whole
// minutes, so intervals never overlap and never leave the day.
func IntervalsFromRegistry(site Site, events []RegistryEvent, dayStart, windowEnd time.Time) []PowerInterval {
	windowEnd = windowEnd.Truncate(time.Minute)
	if !windowEnd.After(dayStart) {
		return nil
	}
	cuts := map[time.Time]bool{dayStart: true}
	for _, e := range events {
		if !e.Counts() {
			continue
		}
		at := e.OccurredAt.Truncate(time.Minute)
		if at.After(dayStart) && at.Before(windowEnd) {
			cuts[at] = true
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
		iv := PowerInterval{Start: from, End: to, Basis: BasisObserved}
		if StateAt(events, TrackStatus, at).Value == StatusDown {
			iv.State = StateOutage
		} else {
			iv.State = StateServed
			iv.Source = servedSource(site,
				StateAt(events, TrackGenerator, at).Value == GeneratorRunning,
				StateAt(events, TrackGrid, at).Value == GridOn)
		}
		if n := len(out); n > 0 && out[n-1].State == iv.State && out[n-1].Source == iv.Source {
			out[n-1].End = iv.End
			continue
		}
		out = append(out, iv)
	}
	return out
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
