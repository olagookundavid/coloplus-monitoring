package domain

import (
	"sort"
	"time"
)

// Check-ins (DECISIONS 106). A person attests that a site was up from the time it
// was last tracked until now, or until a time they give. The span is not fixed: it
// runs from where the last check-in ended. Time inside a check-in is *verified*;
// time nobody attested still reads UP (DECISIONS 085) but is *unverified*. Downtime
// inside a span is not stored on the check-in: it is an ordinary past outage in the
// registry's entries, so every figure keeps coming from those entries.
//
// Verified time and the reporting compliance built from it are Coloplus's own
// measures. A customer is never sent them.

const (
	// CheckinLiveTolerance is how long after a time an entry may be made and still
	// count as made at that time. Later than this it is an update after the fact.
	CheckinLiveTolerance = 15 * time.Minute
	// MaxCheckinSpan is the longest stretch one check-in can attest. A person
	// vouches for what they can answer for; time further back stays unverified.
	MaxCheckinSpan = 48 * time.Hour
	// DefaultCheckinGap is the longest acceptable time between updates, used when
	// nothing sets it. Compliance is counted in slots of this length.
	DefaultCheckinGap = 4 * time.Hour
)

// Checkin is one attestation: the site was up across [CoversFrom, CoversTo], apart
// from the downtime entered in the registry.
type Checkin struct {
	ID         string
	Seq        int64
	SiteID     string
	CoversFrom time.Time
	CoversTo   time.Time
	EnteredAt  time.Time
	EnteredBy  string
	Note       string
	// Clamped is set when the span was cut to MaxCheckinSpan.
	Clamped    bool
	State      EventState
	VoidedBy   string
	VoidedAt   *time.Time
	VoidReason string
	ClientKey  string
}

// Counts reports whether the check-in takes part in the record.
func (c Checkin) Counts() bool { return c.State == EventActive }

// Live reports whether it was entered when it says: its end is not older than the tolerance.
func (c Checkin) Live() bool { return c.EnteredAt.Sub(c.CoversTo) <= CheckinLiveTolerance }

// ValidCheckinGap reports whether d is a gap the system accepts: whole hours that
// divide a day evenly (1, 2, 3, 4, 6, 8, 12 or 24), so slots line up with midnight.
func ValidCheckinGap(d time.Duration) bool {
	if d <= 0 || d%time.Hour != 0 {
		return false
	}
	h := int(d / time.Hour)
	return h >= 1 && h <= 24 && 24%h == 0
}

func localMidnightOf(t time.Time, loc *time.Location) time.Time {
	y, m, d := t.In(loc).Date()
	return time.Date(y, m, d, 0, 0, 0, 0, loc)
}

func sameLocalDay(a, b time.Time, loc *time.Location) bool {
	return localMidnightOf(a, loc).Equal(localMidnightOf(b, loc))
}

// CheckinSpan works out what a check-in ending at to attests. lastEnd is where the
// site was last tracked, nil when it never was; then the span starts at the
// beginning of that local day. A span longer than MaxCheckinSpan is cut, from its
// start, and clamped says so. ok is false when to is not after the last end: that
// time is already tracked.
func CheckinSpan(lastEnd *time.Time, to time.Time, loc *time.Location) (from time.Time, clamped, ok bool) {
	if lastEnd == nil {
		from = localMidnightOf(to, loc)
		if !to.After(from) {
			from = from.AddDate(0, 0, -1)
		}
	} else {
		from = *lastEnd
		if !to.After(from) {
			return time.Time{}, false, false
		}
	}
	if to.Sub(from) > MaxCheckinSpan {
		return to.Add(-MaxCheckinSpan), true, true
	}
	return from, false, true
}

type timeSpan struct{ from, to time.Time }

func mergeCheckinSpans(in []timeSpan) []timeSpan {
	sort.Slice(in, func(i, j int) bool { return in[i].from.Before(in[j].from) })
	var out []timeSpan
	for _, s := range in {
		if n := len(out); n > 0 && !s.from.After(out[n-1].to) {
			if s.to.After(out[n-1].to) {
				out[n-1].to = s.to
			}
			continue
		}
		out = append(out, s)
	}
	return out
}

// VerifiedMinutes is the time inside [from, to) that someone vouched for: covered
// by a check-in, or a stretch the registry's entries say the site was down (the
// outage was reported, so the time is known).
func VerifiedMinutes(events []RegistryEvent, checkins []Checkin, from, to time.Time) int {
	if !to.After(from) {
		return 0
	}
	var spans []timeSpan
	add := func(a, b time.Time) {
		if a.Before(from) {
			a = from
		}
		if b.After(to) {
			b = to
		}
		if b.After(a) {
			spans = append(spans, timeSpan{a, b})
		}
	}
	for _, c := range checkins {
		if c.Counts() {
			add(c.CoversFrom, c.CoversTo)
		}
	}
	for _, s := range RegistrySpans(events, TrackStatus, from, to) {
		if s.Value == StatusDown {
			add(s.From, s.To)
		}
	}
	var total time.Duration
	for _, s := range mergeCheckinSpans(spans) {
		total += s.to.Sub(s.from)
	}
	return int(total / time.Minute)
}

// SlotStatus says how one slot of the day was reported, in the words of the
// reporting-compliance sheet.
type SlotStatus string

const (
	// SlotActual: someone updated the site during the slot, as it happened.
	SlotActual SlotStatus = "actual"
	// SlotLate: nobody did during the slot, but it was reported later the same day.
	SlotLate SlotStatus = "late"
	// SlotMissed: it was reported only on a later day, or never.
	SlotMissed SlotStatus = "missed"
	// SlotDown: the registry says the site was down for the whole slot. Nobody can
	// check a down site in, so no update is expected of it (DECISIONS 106).
	SlotDown SlotStatus = "down"
)

// TrackingSlot is one slot of the day and how it was reported.
type TrackingSlot struct {
	From, To time.Time
	Status   SlotStatus
}

type updatePoint struct {
	occurred, entered time.Time
}

// TrackingSlots cuts [from, to) into slots of the gap's length, from from (a local
// midnight) and leaving out the slot still running, and says how each was reported.
//
// An update is a check-in or a registry entry that counts. It is *live* for a slot
// when it was made within CheckinLiveTolerance of the time it says and that time
// falls in the slot (a time on the slot's last instant belongs to it). A slot with
// a live update is actual. Otherwise a slot that a check-in's span reaches, or that
// holds a later-entered update, was filled after the fact: late when the first of
// those was entered the same local day, missed when a later day. Nothing at all is
// missed. A slot the site was down for from start to end is down: the outage was
// reported, and there was nothing up to check in.
func TrackingSlots(events []RegistryEvent, checkins []Checkin, from, to time.Time, gap time.Duration, loc *time.Location) []TrackingSlot {
	if !to.After(from) {
		return nil
	}
	if gap <= 0 {
		gap = DefaultCheckinGap
	}
	var live []time.Time
	var late []updatePoint
	for _, e := range events {
		if !e.Counts() {
			continue
		}
		if e.EnteredAt.Sub(e.OccurredAt) <= CheckinLiveTolerance {
			live = append(live, e.OccurredAt)
		} else {
			late = append(late, updatePoint{e.OccurredAt, e.EnteredAt})
		}
	}
	var spans []Checkin
	for _, c := range checkins {
		if !c.Counts() {
			continue
		}
		spans = append(spans, c)
		if c.Live() {
			live = append(live, c.CoversTo)
		}
	}

	var down []RegistrySpan
	for _, s := range RegistrySpans(events, TrackStatus, from, to) {
		if s.Value == StatusDown {
			down = append(down, s)
		}
	}

	var out []TrackingSlot
	for a := from; !a.Add(gap).After(to); a = a.Add(gap) {
		b := a.Add(gap)
		slot := TrackingSlot{From: a, To: b, Status: SlotMissed}
		if wholeSlotDown(down, a, b) {
			slot.Status = SlotDown
			out = append(out, slot)
			continue
		}
		isLive := false
		for _, t := range live {
			if t.After(a) && !t.After(b) {
				isLive = true
				break
			}
		}
		if isLive {
			slot.Status = SlotActual
			out = append(out, slot)
			continue
		}
		var first time.Time
		note := func(entered time.Time) {
			if first.IsZero() || entered.Before(first) {
				first = entered
			}
		}
		for _, c := range spans {
			if c.CoversFrom.Before(b) && c.CoversTo.After(a) {
				note(c.EnteredAt)
			}
		}
		for _, u := range late {
			if u.occurred.After(a) && !u.occurred.After(b) {
				note(u.entered)
			}
		}
		if !first.IsZero() && sameLocalDay(first, a, loc) {
			slot.Status = SlotLate
		}
		out = append(out, slot)
	}
	return out
}

// wholeSlotDown says whether the down spans (in order, not overlapping) cover
// [a, b) with no break.
func wholeSlotDown(down []RegistrySpan, a, b time.Time) bool {
	at := a
	for _, s := range down {
		if !s.To.After(at) {
			continue
		}
		if s.From.After(at) {
			return false
		}
		at = s.To
		if !at.Before(b) {
			return true
		}
	}
	return false
}

// ComplianceFigures are Coloplus's measure of how well a stretch of a site was tracked.
type ComplianceFigures struct {
	// EligibleMinutes is the time that should have been tracked; VerifiedMinutes
	// the part someone vouched for; UnverifiedMinutes the rest.
	EligibleMinutes   int
	VerifiedMinutes   int
	UnverifiedMinutes int
	// Expected counts the finished slots the site was not down for throughout;
	// Actual, Late and Missed split them. Missing is Late plus Missed: every
	// expected update that was not made on time. Down counts the finished slots
	// left out because the site was down for all of them.
	Expected, Actual, Late, Missed, Down int
	// CompliancePercent is Actual over Expected; nil when no slot has finished.
	// VerifiedPercent is VerifiedMinutes over EligibleMinutes.
	CompliancePercent *float64
	VerifiedPercent   *float64
}

// Missing is every expected update that was not made as it should: late or missed.
func (f ComplianceFigures) Missing() int { return f.Late + f.Missed }

// Compliance works out the figures for [from, to): from is a local midnight, to is
// no later than now. The caller keeps the window inside the days the site is on the registry.
func Compliance(events []RegistryEvent, checkins []Checkin, from, to time.Time, gap time.Duration, loc *time.Location) ComplianceFigures {
	f := ComplianceFigures{}
	if !to.After(from) {
		return f
	}
	f.EligibleMinutes = int(to.Sub(from) / time.Minute)
	f.VerifiedMinutes = VerifiedMinutes(events, checkins, from, to)
	f.UnverifiedMinutes = f.EligibleMinutes - f.VerifiedMinutes
	for _, s := range TrackingSlots(events, checkins, from, to, gap, loc) {
		if s.Status == SlotDown {
			f.Down++
			continue
		}
		f.Expected++
		switch s.Status {
		case SlotActual:
			f.Actual++
		case SlotLate:
			f.Late++
		default:
			f.Missed++
		}
	}
	f.Add(0, 0, 0, 0) // fills the percentages
	return f
}

// Add folds counts from another stretch into f and refreshes the percentages, so a
// week or a portfolio is summed from its parts and never averaged from percentages.
func (f *ComplianceFigures) Add(eligible, verified int, expected, actual int) {
	f.EligibleMinutes += eligible
	f.VerifiedMinutes += verified
	f.UnverifiedMinutes = f.EligibleMinutes - f.VerifiedMinutes
	f.Expected += expected
	f.Actual += actual
	f.CompliancePercent, f.VerifiedPercent = nil, nil
	if f.Expected > 0 {
		p := 100 * float64(f.Actual) / float64(f.Expected)
		f.CompliancePercent = &p
	}
	if f.EligibleMinutes > 0 {
		p := 100 * float64(f.VerifiedMinutes) / float64(f.EligibleMinutes)
		f.VerifiedPercent = &p
	}
}

// Sum adds another stretch's figures to f.
func (f *ComplianceFigures) Sum(o ComplianceFigures) {
	late, missed, down := f.Late+o.Late, f.Missed+o.Missed, f.Down+o.Down
	f.Add(o.EligibleMinutes, o.VerifiedMinutes, o.Expected, o.Actual)
	f.Late, f.Missed, f.Down = late, missed, down
}
