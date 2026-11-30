package domain

import (
	"fmt"
	"sort"
	"time"
)

type ReportStatus string

const (
	ReportDraft      ReportStatus = "draft"
	ReportSubmitted  ReportStatus = "submitted"
	ReportApproved   ReportStatus = "approved"
	ReportRejected   ReportStatus = "rejected"
	ReportSuperseded ReportStatus = "superseded"
)

func ValidReportStatus(s ReportStatus) bool {
	switch s {
	case ReportDraft, ReportSubmitted, ReportApproved, ReportRejected, ReportSuperseded:
		return true
	}
	return false
}

// ReportSource is where a report's periods came from (decision 077).
type ReportSource string

const (
	SourceManual   ReportSource = "manual"
	SourceRegistry ReportSource = "registry"
)

type IntervalState string

const (
	StateServed IntervalState = "served"
	StateOutage IntervalState = "outage"
)

// Basis says how a value is known. Only observed intervals count towards
// availability; a declared schedule can support a forecast but never
// historical uptime.
type Basis string

const (
	BasisObserved Basis = "observed"
	BasisDeclared Basis = "declared"
)

type PowerInterval struct {
	ID     string
	Start  time.Time
	End    time.Time
	State  IntervalState
	Source PowerSource // required when served
	Basis  Basis
}

// DailyReport is one revision of one site's report for one reporting day.
// An approved report is immutable; a correction is a new, linked revision.
type DailyReport struct {
	ID       string
	SiteID   string
	Date     time.Time // calendar date; only year, month and day matter
	Revision int
	Status   ReportStatus

	AuthorID       string
	Notes          string
	Intervals      []PowerInterval
	GeneratorHours *float64

	SubmittedAt   *time.Time
	ReviewedAt    *time.Time
	ReviewerID    string
	ReviewComment string

	SupersedesID     string
	CorrectionReason string
	// OutageReason is why the site was unavailable that day; required to submit
	// a report that records an outage.
	OutageReason string
	// LateReason is why a late report was late; empty when it was on time.
	LateReason string
	// Source says where the periods came from: typed by hand or drafted from
	// the uptime registry. Empty means manual.
	Source ReportSource

	// RowVersion is the optimistic-concurrency token: every edit must quote
	// the version it was based on.
	RowVersion int
	CreatedAt  time.Time
	UpdatedAt  time.Time
}

// Editable reports whether the reporter may still change the report.
func (r DailyReport) Editable() bool {
	return r.Status == ReportDraft || r.Status == ReportRejected
}

// IsLate reports whether submitting the report for date at now is late: the
// day ended more than the site's freshness window ago, which is when a site
// with nothing newer starts to show "Awaiting update". It follows the site's own
// freshness setting, so it moves when the reporting cadence is agreed.
func IsLate(site Site, date time.Time, now time.Time, loc *time.Location) bool {
	_, dayEnd := DayBounds(date, loc)
	return now.After(dayEnd.Add(time.Duration(site.FreshnessHours) * time.Hour))
}

// DayBounds returns the start (inclusive) and end (exclusive) of the
// reporting day in loc.
func DayBounds(date time.Time, loc *time.Location) (time.Time, time.Time) {
	y, m, d := date.Date()
	start := time.Date(y, m, d, 0, 0, 0, 0, loc)
	return start, time.Date(y, m, d+1, 0, 0, 0, 0, loc)
}

// DayLevelInterval builds the single full-day observed interval for the
// reporter's simplified power-status toggle ("power on all day" / "had an
// outage"). It is observed, not declared: a reporter filing today's status is
// reporting what they saw, just at day resolution rather than minute
// resolution, and only an observed interval establishes availability
// (Summarise, Condition). The end is capped at now, truncated to the minute,
// so a same-day report never claims to observe its own remaining hours; those
// stay correctly unknown until a later report covers them. For a past date
// this resolves to the full day.
func DayLevelInterval(site Site, date time.Time, state IntervalState, now time.Time, loc *time.Location) PowerInterval {
	start, dayEnd := DayBounds(date, loc)
	end := dayEnd
	if now.Before(dayEnd) {
		end = now.Truncate(time.Minute)
	}
	iv := PowerInterval{Start: start, End: end, State: state, Basis: BasisObserved}
	if state == StateServed {
		iv.Source = SourceGrid
	}
	return iv
}

// GeneratorHoursOf is how long the generator ran according to an approved
// report: the figure the reporter gave for the day, otherwise the time the
// report shows the site served from the generator. A day reported as served
// from the grid therefore counts as no generator running, which is what that
// report says.
func GeneratorHoursOf(r DailyReport) float64 {
	if r.GeneratorHours != nil {
		return *r.GeneratorHours
	}
	var d time.Duration
	for _, iv := range r.Intervals {
		if iv.Basis == BasisObserved && iv.State == StateServed && iv.Source == SourceGenerator {
			d += iv.End.Sub(iv.Start)
		}
	}
	return d.Hours()
}

// ValidateGeneratorHours checks the reporter's generator runtime entry.
// Required only when the day had an outage; always within one day's hours.
// No numeric cap is specified in the PRD beyond "runtime against the
// period", so a day's 24 hours is the chosen bound.
func ValidateGeneratorHours(hours *float64, hadOutage bool) []string {
	if hours == nil {
		if hadOutage {
			return []string{"enter the generator runtime hours for a day with an outage"}
		}
		return nil
	}
	if *hours < 0 || *hours > 24 {
		return []string{"generator runtime hours must be between 0 and 24"}
	}
	return nil
}

// ValidateIntervals checks a report's intervals against the PRD's entry
// rules and returns every problem found, worded for the reporter.
func ValidateIntervals(site Site, date time.Time, intervals []PowerInterval, now time.Time, loc *time.Location) []string {
	var problems []string
	dayStart, dayEnd := DayBounds(date, loc)

	for i, iv := range intervals {
		n := i + 1
		switch {
		case !iv.End.After(iv.Start):
			problems = append(problems, fmt.Sprintf("interval %d: the end must be after the start", n))
			continue
		case iv.Start.Second() != 0 || iv.End.Second() != 0 || iv.Start.Nanosecond() != 0 || iv.End.Nanosecond() != 0:
			problems = append(problems, fmt.Sprintf("interval %d: times must be whole minutes", n))
			continue
		}
		if iv.Start.Before(dayStart) || iv.End.After(dayEnd) {
			problems = append(problems, crossesDay(n, date, iv, dayStart, dayEnd, loc))
		}
		if iv.End.After(now) {
			problems = append(problems, fmt.Sprintf("interval %d: an observation cannot end in the future", n))
		}
		switch iv.State {
		case StateServed:
			if iv.Source == "" {
				problems = append(problems, fmt.Sprintf("interval %d: say which power source served the site", n))
			} else if !site.HasSource(iv.Source) {
				problems = append(problems, fmt.Sprintf("interval %d: %q is not an installed source at this site", n, iv.Source))
			}
		case StateOutage:
			if iv.Source != "" {
				problems = append(problems, fmt.Sprintf("interval %d: an outage has no serving source", n))
			}
		default:
			problems = append(problems, fmt.Sprintf("interval %d: the state must be served or outage", n))
		}
		if iv.Basis != BasisObserved && iv.Basis != BasisDeclared {
			problems = append(problems, fmt.Sprintf("interval %d: the basis must be observed or declared", n))
		}
	}

	// A served and an outage interval may never overlap: the site cannot be
	// both. Only observed intervals are compared.
	for i, a := range intervals {
		for j := i + 1; j < len(intervals); j++ {
			b := intervals[j]
			if a.Basis != BasisObserved || b.Basis != BasisObserved || a.State == b.State {
				continue
			}
			if a.State != StateServed && a.State != StateOutage || b.State != StateServed && b.State != StateOutage {
				continue
			}
			if a.Start.Before(b.End) && b.Start.Before(a.End) {
				problems = append(problems, fmt.Sprintf("intervals %d and %d contradict each other: the site cannot be served and in outage at the same time", i+1, j+1))
			}
		}
	}
	return problems
}

// Span is a half-open time range.
type Span struct{ Start, End time.Time }

// mergeSpans returns the union of spans as sorted, non-overlapping spans.
// Duplicates and overlaps collapse so no minute is counted twice.
func mergeSpans(spans []Span) []Span {
	if len(spans) == 0 {
		return nil
	}
	sorted := append([]Span(nil), spans...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].Start.Before(sorted[j].Start) })

	merged := []Span{sorted[0]}
	for _, s := range sorted[1:] {
		last := &merged[len(merged)-1]
		if !s.Start.After(last.End) {
			if s.End.After(last.End) {
				last.End = s.End
			}
			continue
		}
		merged = append(merged, s)
	}
	return merged
}

func clipMinutes(spans []Span, from, to time.Time) int {
	var total time.Duration
	for _, s := range mergeSpans(spans) {
		start, end := s.Start, s.End
		if start.Before(from) {
			start = from
		}
		if end.After(to) {
			end = to
		}
		if end.After(start) {
			total += end.Sub(start)
		}
	}
	return int(total / time.Minute)
}

// DailySummary holds the PRD's metrics for one site and one day. A nil
// percentage means "not applicable" or "unavailable", never zero.
type DailySummary struct {
	EligibleMinutes int // S
	ServedMinutes   int // U
	OutageMinutes   int // D
	UnknownMinutes  int // X = S - U - D
	// AssumedMinutes is the unreported time counted as available because the
	// site is available by default (X, for such a site; 0 otherwise). It is
	// never confirmed: ConfirmedServedShare still counts only observed time.
	AssumedMinutes int
	// ExcludedMinutes is approved planned maintenance taken out of the eligible
	// time. CarriedMinutes is an outage assumed to continue from the day before
	// until someone reported; it is not confirmed and not counted as coverage.
	ExcludedMinutes int
	CarriedMinutes  int
	// SourceMinutes is how long each source was reported serving the site, each
	// counted once however its intervals overlap. Sources can overlap each
	// other, so the figures need not add up to ServedMinutes.
	SourceMinutes map[PowerSource]int

	// The numerator and denominator of ReportedAvailability, kept so sites
	// that count unreported time differently can still be pooled.
	availNum, availDen int

	// Coverage is 100 x (U+D) / S.
	Coverage *float64
	// ReportedAvailability is 100 x U / (U+D) when unreported time is unknown,
	// and 100 x (S-D) / S when the site is available by default.
	ReportedAvailability *float64
	// ConfirmedServedShare is 100 x U / S, the availability lower bound.
	ConfirmedServedShare *float64
}

// Provisional is true when unknown time remains.
func (s DailySummary) Provisional() bool { return s.UnknownMinutes > 0 }

// Summarise computes the daily metrics from observed intervals, clipped to
// the site's service window on the reporting day.
func Summarise(site Site, date time.Time, intervals []PowerInterval, loc *time.Location) DailySummary {
	dayStart, _ := DayBounds(date, loc)
	from := dayStart.Add(time.Duration(site.ServiceStartMinute) * time.Minute)
	to := dayStart.Add(time.Duration(site.ServiceEndMinute) * time.Minute)
	return summarise(from, to, intervals, site.DefaultAvailable(), DayAdjust{})
}

// SummariseAdjusted is Summarise with the facts that live outside the day's
// own report: planned maintenance taken out, and an outage carried over from
// the day before.
func SummariseAdjusted(site Site, date time.Time, intervals []PowerInterval, loc *time.Location, adj DayAdjust) DailySummary {
	dayStart, _ := DayBounds(date, loc)
	from := dayStart.Add(time.Duration(site.ServiceStartMinute) * time.Minute)
	to := dayStart.Add(time.Duration(site.ServiceEndMinute) * time.Minute)
	return summarise(from, to, intervals, site.DefaultAvailable(), adj)
}

func summarise(from, to time.Time, intervals []PowerInterval, defaultAvailable bool, adj DayAdjust) DailySummary {
	var served, outage []Span
	bySource := map[PowerSource][]Span{}
	for _, iv := range intervals {
		if iv.Basis != BasisObserved {
			continue
		}
		switch iv.State {
		case StateServed:
			served = append(served, Span{iv.Start, iv.End})
			if iv.Source != "" {
				bySource[iv.Source] = append(bySource[iv.Source], Span{iv.Start, iv.End})
			}
		case StateOutage:
			outage = append(outage, Span{iv.Start, iv.End})
		}
	}

	// Planned maintenance is taken out of the window and out of what was
	// reported inside it. The windows never overlap one another (they are
	// refused when requested), so each is removed separately.
	excluded := 0
	excl := adj.clippedExclusions(from, to)
	for _, e := range excl {
		excluded += int(e.End.Sub(e.Start) / time.Minute)
	}
	minusExcluded := func(spans []Span, total int) int {
		for _, e := range excl {
			total -= clipMinutes(spans, e.Start, e.End)
		}
		return total
	}

	s := int(to.Sub(from)/time.Minute) - excluded
	u := minusExcluded(served, clipMinutes(served, from, to))
	d := minusExcluded(outage, clipMinutes(outage, from, to))
	// An outage carried over from the day before is assumed, not reported.
	carried := 0
	if adj.Carried != nil {
		c := []Span{*adj.Carried}
		carried = minusExcluded(c, clipMinutes(c, from, to))
	}
	sum := DailySummary{
		EligibleMinutes: s, ServedMinutes: u, OutageMinutes: d, UnknownMinutes: s - u - d - carried,
		ExcludedMinutes: excluded, CarriedMinutes: carried,
	}
	for src, spans := range bySource {
		if m := minusExcluded(spans, clipMinutes(spans, from, to)); m > 0 {
			if sum.SourceMinutes == nil {
				sum.SourceMinutes = map[PowerSource]int{}
			}
			sum.SourceMinutes[src] = m
		}
	}

	if s > 0 {
		sum.Coverage = pct(u+d, s)
		sum.ConfirmedServedShare = pct(u, s)
	}
	if defaultAvailable {
		sum.AssumedMinutes = s - u - d - carried
		sum.availNum, sum.availDen = s-d-carried, s
	} else {
		sum.availNum, sum.availDen = u, u+d+carried
	}
	if sum.availDen > 0 {
		sum.ReportedAvailability = pct(sum.availNum, sum.availDen)
	}
	return sum
}

func pct(part, whole int) *float64 {
	v := 100 * float64(part) / float64(whole)
	return &v
}

// PortfolioSummary pools sites by eligible minutes rather than averaging
// their percentages, as the PRD requires.
func PortfolioSummary(sites []DailySummary) DailySummary {
	var total DailySummary
	for _, s := range sites {
		total.EligibleMinutes += s.EligibleMinutes
		total.ServedMinutes += s.ServedMinutes
		total.OutageMinutes += s.OutageMinutes
		total.UnknownMinutes += s.UnknownMinutes
		total.AssumedMinutes += s.AssumedMinutes
		total.ExcludedMinutes += s.ExcludedMinutes
		total.CarriedMinutes += s.CarriedMinutes
		for src, m := range s.SourceMinutes {
			if total.SourceMinutes == nil {
				total.SourceMinutes = map[PowerSource]int{}
			}
			total.SourceMinutes[src] += m
		}
		total.availNum += s.availNum
		total.availDen += s.availDen
	}
	if total.EligibleMinutes > 0 {
		total.Coverage = pct(total.ServedMinutes+total.OutageMinutes, total.EligibleMinutes)
		total.ConfirmedServedShare = pct(total.ServedMinutes, total.EligibleMinutes)
	}
	if total.availDen > 0 {
		total.ReportedAvailability = pct(total.availNum, total.availDen)
	}
	return total
}

// DayBarColor is the trailing-days strip's per-day signal.
type DayBarColor string

const (
	BarColorGreen DayBarColor = "green" // reported, no outage
	BarColorAmber DayBarColor = "amber" // reported, had an outage
	BarColorRed   DayBarColor = "red"   // no approved report that day -- a visible gap
)

// DayBar classifies one day for the trailing-days strip. reported is whether
// an approved report exists for that site and day; a missing day is always a
// visible gap, never shown as available or silently skipped.
func DayBar(reported bool, outageMinutes int) DayBarColor {
	if !reported {
		return BarColorRed
	}
	if outageMinutes > 0 {
		return BarColorAmber
	}
	return BarColorGreen
}

// SiteCondition is the plain label shown to customers.
type SiteCondition string

const (
	ConditionAvailable      SiteCondition = "available"
	ConditionOutageReported SiteCondition = "outage_reported"
	ConditionAwaitingUpdate SiteCondition = "awaiting_update"
)

// LastObservedEnd is the end of the latest observed interval, the moment the
// site was last known to be in a state. ok is false when nothing was observed.
func (r DailyReport) LastObservedEnd() (end time.Time, ok bool) {
	for _, iv := range r.Intervals {
		if iv.Basis == BasisObserved && (!ok || iv.End.After(end)) {
			end, ok = iv.End, true
		}
	}
	return end, ok
}

// Condition decides the customer-facing label from the latest approved
// report. An overdue or empty report is "awaiting update" and can never look
// like confirmed availability.
func Condition(site Site, latest *DailyReport, now time.Time) SiteCondition {
	if latest == nil {
		return ConditionAwaitingUpdate
	}
	asOf, ok := latest.LastObservedEnd()
	if !ok || now.Sub(asOf) > time.Duration(site.FreshnessHours)*time.Hour {
		return ConditionAwaitingUpdate
	}
	if lastKnownState(latest) == StateOutage {
		return ConditionOutageReported
	}
	return ConditionAvailable
}

// RegistryCondition is the label for a site on the uptime registry. Its status
// is the registry's live one, so it never waits for a report: a site the
// registry says is down shows an outage, any other shows available (the status
// itself says whether that was entered or is the default; see DECISIONS 083).
func RegistryCondition(down bool) SiteCondition {
	if down {
		return ConditionOutageReported
	}
	return ConditionAvailable
}

// CurrentSource is the power source the site was last observed running on. It
// is empty unless the latest observed interval is a served one, so a stale or
// outage report never names a source.
func CurrentSource(r *DailyReport) PowerSource {
	if r == nil {
		return ""
	}
	var last *PowerInterval
	for i := range r.Intervals {
		iv := &r.Intervals[i]
		if iv.Basis == BasisObserved && (last == nil || iv.End.After(last.End)) {
			last = iv
		}
	}
	if last == nil || last.State != StateServed {
		return ""
	}
	return last.Source
}

// lastKnownState is the state of the latest observed interval.
func lastKnownState(r *DailyReport) IntervalState {
	var last *PowerInterval
	for i := range r.Intervals {
		iv := &r.Intervals[i]
		if iv.Basis == BasisObserved && (last == nil || iv.End.After(last.End)) {
			last = iv
		}
	}
	if last == nil {
		return ""
	}
	return last.State
}

// crossesDay words the error for an interval that leaves the reporting day,
// naming the two parts to enter so nobody has to work them out.
func crossesDay(n int, date time.Time, iv PowerInterval, dayStart, dayEnd time.Time, loc *time.Location) string {
	const hm = "15:04"
	day := date.Format("2 Jan 2006")
	switch {
	case iv.Start.Before(dayStart) && iv.End.After(dayStart):
		return fmt.Sprintf("interval %d: it starts before %s. Enter %s to %s in the previous day's report, and %s to %s here",
			n, day, iv.Start.In(loc).Format(hm), "24:00", "00:00", iv.End.In(loc).Format(hm))
	case iv.Start.Before(dayEnd) && iv.End.After(dayEnd):
		return fmt.Sprintf("interval %d: it runs past midnight. Enter %s to 24:00 here, and 00:00 to %s in the next day's report",
			n, iv.Start.In(loc).Format(hm), iv.End.In(loc).Format(hm))
	}
	return fmt.Sprintf("interval %d: must stay within %s", n, day)
}

// HasObservedOutage reports whether the report records any observed outage.
func (r DailyReport) HasObservedOutage() bool {
	for _, iv := range r.Intervals {
		if iv.Basis == BasisObserved && iv.State == StateOutage {
			return true
		}
	}
	return false
}

// OutageSpans are a report's observed outages, merged so none is counted
// twice, and clipped to the site's service window on the reporting day.
func OutageSpans(site Site, date time.Time, intervals []PowerInterval, loc *time.Location) []Span {
	dayStart, _ := DayBounds(date, loc)
	from := dayStart.Add(time.Duration(site.ServiceStartMinute) * time.Minute)
	to := dayStart.Add(time.Duration(site.ServiceEndMinute) * time.Minute)
	var spans []Span
	for _, iv := range intervals {
		if iv.Basis == BasisObserved && iv.State == StateOutage {
			spans = append(spans, Span{iv.Start, iv.End})
		}
	}
	var out []Span
	for _, s := range mergeSpans(spans) {
		if s.Start.Before(from) {
			s.Start = from
		}
		if s.End.After(to) {
			s.End = to
		}
		if s.End.After(s.Start) {
			out = append(out, s)
		}
	}
	return out
}

// SpanMinutes is the time the spans cover inside from..to, in whole minutes,
// with overlaps counted once.
func SpanMinutes(spans []Span, from, to time.Time) int { return clipMinutes(spans, from, to) }
