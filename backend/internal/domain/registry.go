package domain

import (
	"fmt"
	"sort"
	"strings"
	"time"
)

// The Uptime Registry (decision 076) keeps three tracks for each site: whether
// the site is up or down, whether its generator is running and whether the grid
// is on. Each entry says what changed and when. Nothing is stored for the time
// in between: a value holds until the next entry, across midnight, so the day by
// day record, the downtime minutes and the fuel use are all worked out from the
// entries and cannot disagree with them.

type RegistryTrack string

const (
	TrackStatus    RegistryTrack = "status"
	TrackGenerator RegistryTrack = "generator"
	TrackGrid      RegistryTrack = "grid"
)

const (
	StatusUp   = "up"
	StatusDown = "down"
	// StatusPendingConfirmation says a sign of an outage was seen but the site is
	// not yet confirmed DOWN (DECISIONS 088). It is not an outage: it opens no
	// incident and counts as up for every figure, until it is confirmed with the
	// real cause (a DOWN entry at the same moment) or cleared (an UP entry). It is
	// not called "pending" because an entry waiting for a supervisor already is.
	StatusPendingConfirmation = "pending_confirmation"

	GeneratorRunning = "running"
	GeneratorStopped = "stopped"

	GridOn  = "on"
	GridOff = "off"
)

type EventState string

const (
	EventActive   EventState = "active"
	EventPending  EventState = "pending"
	EventRejected EventState = "rejected"
	EventVoided   EventState = "voided"
)

// DefaultValue is what a track reads before anything has been entered: a site
// is up, its generator stopped and the grid on. It is only ever an assumption,
// and the figures say so.
func (t RegistryTrack) DefaultValue() string {
	switch t {
	case TrackGenerator:
		return GeneratorStopped
	case TrackGrid:
		return GridOn
	}
	return StatusUp
}

// ValidValue reports whether v is a value this track can take.
func (t RegistryTrack) ValidValue(v string) bool {
	switch t {
	case TrackStatus:
		return v == StatusUp || v == StatusDown || v == StatusPendingConfirmation
	case TrackGenerator:
		return v == GeneratorRunning || v == GeneratorStopped
	case TrackGrid:
		return v == GridOn || v == GridOff
	}
	return false
}

// RegistryEvent is one entry: at OccurredAt the track changed to Value.
// EnteredAt is when someone recorded it; the two differ for a late entry.
type RegistryEvent struct {
	ID         string
	Seq        int64
	SiteID     string
	Track      RegistryTrack
	Value      string
	OccurredAt time.Time
	EnteredAt  time.Time
	EnteredBy  string
	// ReasonCode and Note explain a DOWN entry.
	ReasonCode string
	Note       string
	State      EventState

	DecidedBy    string
	DecidedAt    *time.Time
	DecisionNote string
	VoidedBy     string
	VoidedAt     *time.Time
	VoidReason   string

	// IncidentID is the incident a DOWN entry opened, or the one an UP entry
	// restored. MaintenanceID links an entry made inside an approved window.
	IncidentID    string
	MaintenanceID string
	ClientKey     string
	// PairID is set on the UP half of a past outage (DECISIONS 093): it names the
	// DOWN entered with it. The two are approved, rejected and voided together.
	PairID string
}

// Counts reports whether the entry takes part in the record.
func (e RegistryEvent) Counts() bool { return e.State == EventActive }

// DowntimeReason is one choice in the two-level list shown when a site is marked down.
type DowntimeReason struct {
	Code             string
	Component        string
	Subgroup         string
	Label            string
	NeedsNote        bool
	IncidentCategory IncidentCategory
	Active           bool
}

// SiteOperations are the values a supervisor or administrator sets for a site.
type SiteOperations struct {
	SiteID string
	// RegistryStartedOn is the first day the site's reports come from the
	// registry. Before it, report periods are typed by hand.
	RegistryStartedOn   *time.Time
	FuelThresholdLitres *float64
	VoltageMin          *float64
	VoltageMax          *float64
}

type AlertKind string

const (
	AlertSiteDown AlertKind = "site_down"
	AlertSiteUp   AlertKind = "site_up"
	AlertFuelLow  AlertKind = "fuel_low"
)

func ValidAlertKind(k AlertKind) bool {
	return k == AlertSiteDown || k == AlertSiteUp || k == AlertFuelLow
}

type AlertMode string

const (
	AlertSupervisors             AlertMode = "supervisors"
	AlertSupervisorsAndReporters AlertMode = "supervisors_and_reporters"
	AlertSelected                AlertMode = "selected"
	// AlertRoles tells everyone who holds one of the chosen roles and can see the site.
	AlertRoles AlertMode = "roles"
)

func ValidAlertMode(m AlertMode) bool {
	return m == AlertSupervisors || m == AlertSupervisorsAndReporters || m == AlertSelected || m == AlertRoles
}

// AlertRule says who is told about one kind of alert at one site.
type AlertRule struct {
	SiteID  string
	Kind    AlertKind
	Mode    AlertMode
	UserIDs []string
	// RoleIDs are the roles told when Mode is roles.
	RoleIDs []string
}

// DefaultAlertMode is used for a site nobody has configured. Low fuel keeps
// going to the people who record fuel, as it always has.
func DefaultAlertMode(k AlertKind) AlertMode {
	if k == AlertFuelLow {
		return AlertSupervisorsAndReporters
	}
	return AlertSupervisors
}

// RegistryRules are the limits entries are held to.
type RegistryRules struct {
	// BackdateWindow is how far back a person may set the time something
	// happened. An older entry waits for a supervisor.
	BackdateWindow time.Duration
}

// IsLate reports whether an entry is older than the backdating window.
func (r RegistryRules) IsLate(occurred, now time.Time) bool {
	return now.Sub(occurred) > r.BackdateWindow
}

// sortEvents orders entries by when they happened, then when they were entered.
func sortEvents(events []RegistryEvent) {
	sort.SliceStable(events, func(i, j int) bool {
		if !events[i].OccurredAt.Equal(events[j].OccurredAt) {
			return events[i].OccurredAt.Before(events[j].OccurredAt)
		}
		if !events[i].EnteredAt.Equal(events[j].EnteredAt) {
			return events[i].EnteredAt.Before(events[j].EnteredAt)
		}
		return events[i].Seq < events[j].Seq
	})
}

// forTrack returns the entries of one track that count, in order.
func forTrack(events []RegistryEvent, track RegistryTrack) []RegistryEvent {
	var out []RegistryEvent
	for _, e := range events {
		if e.Track == track && e.Counts() {
			out = append(out, e)
		}
	}
	sortEvents(out)
	return out
}

// TrackState is a track's value at one moment.
type TrackState struct {
	Value string
	// Since is when it took this value; the zero time when nothing has ever
	// been entered and the value is only the default.
	Since time.Time
	// Event is the entry that set it, nil for the default.
	Event *RegistryEvent
}

// StateAt reads a track at time t: the last entry at or before t, or the default.
func StateAt(events []RegistryEvent, track RegistryTrack, t time.Time) TrackState {
	state := TrackState{Value: track.DefaultValue()}
	for _, e := range forTrack(events, track) {
		if e.OccurredAt.After(t) {
			break
		}
		e := e
		state = TrackState{Value: e.Value, Since: e.OccurredAt, Event: &e}
	}
	return state
}

// RegistrySpan is a stretch of a track with one value, inside the window asked for.
type RegistrySpan struct {
	Value    string
	From, To time.Time
	// Event is the entry that began the span, nil while the value is the default.
	Event *RegistryEvent
	// EndedBy is the entry that ended it, nil when it runs to the end of the window.
	EndedBy *RegistryEvent
}

func (s RegistrySpan) Minutes() float64 { return s.To.Sub(s.From).Minutes() }

// Spans lays a track out as consecutive spans over [from, to). A value carries
// across the start of the window from the entry before it.
func RegistrySpans(events []RegistryEvent, track RegistryTrack, from, to time.Time) []RegistrySpan {
	if !to.After(from) {
		return nil
	}
	list := forTrack(events, track)
	cur := StateAt(events, track, from)
	var out []RegistrySpan
	start := from
	for _, e := range list {
		if !e.OccurredAt.After(from) {
			continue
		}
		if !e.OccurredAt.Before(to) {
			break
		}
		if e.Value == cur.Value {
			continue
		}
		ev := e
		// Two entries at one moment (a pending confirmation, then its DOWN) leave
		// no time between them: the first is history, not a stretch of the track.
		if e.OccurredAt.After(start) {
			out = append(out, RegistrySpan{Value: cur.Value, From: start, To: e.OccurredAt, Event: cur.Event, EndedBy: &ev})
		}
		start = e.OccurredAt
		cur = TrackState{Value: e.Value, Since: e.OccurredAt, Event: &ev}
	}
	return append(out, RegistrySpan{Value: cur.Value, From: start, To: to, Event: cur.Event})
}

// RegistryFigures are the numbers for a day, or for the part of today that has passed.
type RegistryFigures struct {
	WindowMinutes   int
	DowntimeMinutes int
	// Outages counts the down spans that touch the window.
	Outages int
	// MTTRMinutes is the mean whole duration, from the DOWN entry to the UP entry,
	// of the outages restored inside the window; nil while none has been. An
	// outage still down is not restored and is left out of the mean.
	MTTRMinutes *float64
	// RestoredOutages is how many outages were restored inside the window;
	// OpenOutages how many were still down at its end (so RestoredOutages plus
	// OpenOutages is Outages).
	RestoredOutages int
	OpenOutages     int
	// AvailabilityPercent is the share of the window the site was not down; nil
	// for an empty window.
	AvailabilityPercent *float64
	// AssumedMinutes is the up time nobody entered: before the day's first status
	// entry, or all of it when there was none. It is assumed, never confirmed.
	AssumedMinutes int
}

// RegistryDayFigures works out the figures for [from, to) from the status entries.
func RegistryDayFigures(events []RegistryEvent, from, to time.Time) RegistryFigures {
	f := RegistryFigures{}
	if !to.After(from) {
		return f
	}
	f.WindowMinutes = int(to.Sub(from) / time.Minute)
	spans := RegistrySpans(events, TrackStatus, from, to)

	var downtime, restoredWhole time.Duration
	for _, s := range spans {
		if s.Value != StatusDown {
			continue
		}
		downtime += s.To.Sub(s.From)
		f.Outages++
		if s.EndedBy == nil {
			f.OpenOutages++
			continue
		}
		f.RestoredOutages++
		// The whole outage counts, from the DOWN entry, however many days it ran.
		began := s.From
		if s.Event != nil && s.Event.OccurredAt.Before(began) {
			began = s.Event.OccurredAt
		}
		restoredWhole += s.EndedBy.OccurredAt.Sub(began)
	}
	f.DowntimeMinutes = int(downtime / time.Minute)
	if f.RestoredOutages > 0 {
		m := restoredWhole.Minutes() / float64(f.RestoredOutages)
		f.MTTRMinutes = &m
	}
	if f.WindowMinutes > 0 {
		a := 100 * float64(f.WindowMinutes-f.DowntimeMinutes) / float64(f.WindowMinutes)
		f.AvailabilityPercent = &a
	}

	// Up time before the first status entry of the window was never entered.
	var firstEntry *time.Time
	for _, e := range forTrack(events, TrackStatus) {
		if !e.OccurredAt.Before(from) && e.OccurredAt.Before(to) {
			t := e.OccurredAt
			firstEntry = &t
			break
		}
	}
	end := to
	if firstEntry != nil {
		end = *firstEntry
	}
	var assumed time.Duration
	for _, s := range spans {
		if s.Value != StatusUp || !s.From.Before(end) {
			continue
		}
		to := s.To
		if to.After(end) {
			to = end
		}
		assumed += to.Sub(s.From)
	}
	f.AssumedMinutes = int(assumed / time.Minute)
	return f
}

// RegistryHour is one hour of the day in the day view.
type RegistryHour struct {
	Hour int
	// Status is "up", "down", "mixed", "pending_confirmation" (the site was not
	// down in the hour but part of it was pending confirmation, and counts as up)
	// or "" for an hour that has not happened.
	Status      string
	DownMinutes int
}

// Hours splits a day into 24 cells from the status entries. dayStart is local
// midnight; hours at or after windowEnd have not happened yet.
func RegistryHours(events []RegistryEvent, dayStart, windowEnd time.Time) []RegistryHour {
	spans := RegistrySpans(events, TrackStatus, dayStart, dayStart.Add(24*time.Hour))
	out := make([]RegistryHour, 24)
	for h := 0; h < 24; h++ {
		hs := dayStart.Add(time.Duration(h) * time.Hour)
		he := hs.Add(time.Hour)
		out[h].Hour = h
		if !hs.Before(windowEnd) {
			continue
		}
		if he.After(windowEnd) {
			he = windowEnd
		}
		var down, pending time.Duration
		for _, s := range spans {
			if s.Value != StatusDown && s.Value != StatusPendingConfirmation {
				continue
			}
			from, to := s.From, s.To
			if from.Before(hs) {
				from = hs
			}
			if to.After(he) {
				to = he
			}
			if to.After(from) {
				if s.Value == StatusDown {
					down += to.Sub(from)
				} else {
					pending += to.Sub(from)
				}
			}
		}
		out[h].DownMinutes = int(down / time.Minute)
		switch {
		case down == 0 && pending > 0:
			out[h].Status = StatusPendingConfirmation
		case down == 0:
			out[h].Status = StatusUp
		case down >= he.Sub(hs):
			out[h].Status = StatusDown
		default:
			out[h].Status = "mixed"
		}
	}
	return out
}

// GeneratorMinutes is how long the generator ran inside [from, to).
func GeneratorMinutes(events []RegistryEvent, from, to time.Time) float64 {
	var total time.Duration
	for _, s := range RegistrySpans(events, TrackGenerator, from, to) {
		if s.Value == GeneratorRunning {
			total += s.To.Sub(s.From)
		}
	}
	return total.Minutes()
}

// LongestGapHours is the longest stretch inside [from, to) with no status
// entry at all -- not even one later voided or rejected still shows a human
// was looking (silent-gap detection: time with no entry counts as up, 085,
// so a long quiet stretch could just as well hide an unrecorded outage). to
// counts as the end of the last gap when nothing was ever entered after the
// window's last entry.
func LongestGapHours(events []RegistryEvent, from, to time.Time) float64 {
	list := forTrack(events, TrackStatus)
	longest := 0 * time.Second
	last := from
	for _, e := range list {
		if e.OccurredAt.Before(from) {
			last = from
			continue
		}
		if e.OccurredAt.After(to) {
			break
		}
		if gap := e.OccurredAt.Sub(last); gap > longest {
			longest = gap
		}
		last = e.OccurredAt
	}
	if gap := to.Sub(last); gap > longest {
		longest = gap
	}
	return longest.Hours()
}

// ConflictWith says why a new entry cannot be added to the record as it stands,
// or "" when it can. An entry must change the track, and must not make the next
// entry pointless.
func ConflictWith(events []RegistryEvent, track RegistryTrack, value string, occurred time.Time, loc *time.Location) string {
	before := StateAt(events, track, occurred)
	if track == TrackStatus {
		if msg := pendingConflict(events, before, value, occurred); msg != "" {
			return msg
		}
	}
	if before.Value == value {
		if track == TrackStatus && value == StatusUp {
			// Usually the end of a late DOWN that is still waiting for approval, or
			// of an outage nobody entered: both go in whole as a past outage.
			return "it is already UP at that time; " + pastOutageHint
		}
		return fmt.Sprintf("it is already %s at that time", strings.ToUpper(value))
	}
	for _, e := range forTrack(events, track) {
		if e.OccurredAt.After(occurred) {
			if e.Value == value {
				at := e.OccurredAt.In(loc).Format("2 Jan 15:04")
				if track == TrackStatus && value == StatusDown {
					return fmt.Sprintf("a later DOWN at %s is already on record; %s", at, pastOutageHint)
				}
				return fmt.Sprintf("an entry at %s already records it as %s; void that one first", at, strings.ToUpper(value))
			}
			break
		}
	}
	return ""
}

// pastOutageHint points a refused status entry to the past outage (DECISIONS
// 093), the way to add an outage that is already over.
const pastOutageHint = "if the outage is already over, use Add a past outage and give the time it went down and the time it came back"

// PastOutageConflict says why an outage from from to to cannot be added to the
// record as one DOWN and one UP (DECISIONS 093), or "" when it can. The site has
// to be UP at the start, and no status entry may fall inside the outage, its two
// ends included. Nothing after it changes: the site is UP again at to, as it was.
func PastOutageConflict(events []RegistryEvent, from, to time.Time, loc *time.Location) string {
	if !to.After(from) {
		return "the end of the outage has to be after its start"
	}
	switch StateAt(events, TrackStatus, from).Value {
	case StatusDown:
		return "the site is already DOWN at the start of that outage; void that entry first, or choose other times"
	case StatusPendingConfirmation:
		return "the site is pending confirmation at the start of that outage; confirm or clear it first"
	}
	for _, e := range forTrack(events, TrackStatus) {
		if e.OccurredAt.Before(from) {
			continue
		}
		if e.OccurredAt.After(to) {
			break
		}
		return fmt.Sprintf("an entry at %s (%s) falls inside that outage; void it first, or choose other times",
			e.OccurredAt.In(loc).Format("2 Jan 15:04"), strings.ToUpper(strings.ReplaceAll(e.Value, "_", " ")))
	}
	return ""
}

// pendingConflict holds a status entry to the rules of the pending confirmation
// (DECISIONS 088): it is only entered from UP and after every other status entry,
// it is completed (with a DOWN carrying the cause) or cleared (an UP) before
// anything else, and a DOWN is never entered while one is waiting.
func pendingConflict(events []RegistryEvent, before TrackState, value string, occurred time.Time) string {
	// Only the next status entry matters: a pending confirmation further on, with
	// an UP between, is not touched by an entry here.
	var next *RegistryEvent
	for _, e := range forTrack(events, TrackStatus) {
		if e.OccurredAt.After(occurred) {
			e := e
			next = &e
			break
		}
	}
	laterAny := next != nil
	nextPending := next != nil && next.Value == StatusPendingConfirmation
	switch value {
	case StatusPendingConfirmation:
		switch {
		case before.Value == StatusDown:
			return "the site is already DOWN at that time; there is nothing to confirm"
		case before.Value == StatusPendingConfirmation:
			return "the site is already pending confirmation; confirm it as DOWN with the cause, or mark it UP"
		case laterAny:
			return "a later status entry is already on record; a pending confirmation has to come after it"
		}
	case StatusDown:
		if before.Value == StatusPendingConfirmation {
			return "the site is pending confirmation: confirm or clear the pending entry first, and give the cause when you confirm it"
		}
		if nextPending {
			return "a pending confirmation comes right after that time, and it can only follow an UP; enter it as a past outage with its end time instead"
		}
	}
	return ""
}

// VoltageReading is one simulated hourly reading, never a measurement. The range
// it was drawn from is kept with it.
type VoltageReading struct {
	SiteID    string
	HourStart time.Time
	Volts     float64
	RangeMin  float64
	RangeMax  float64
}

// ReportSpan is a stretch of an approved report's day.
type ReportSpan struct {
	Value    string // StatusUp or StatusDown
	From, To time.Time
	// Assumed is set for time the report does not cover: up by default, never
	// confirmed.
	Assumed bool
}

// ReportDay lays an approved report's day out the way the registry lays out a
// live one, for the customer's past days: reported served time is UP, reported
// outage is DOWN, and time the report does not cover is UP but assumed. Declared
// intervals do not count (only observed ones do).
func ReportDay(intervals []PowerInterval, from, to time.Time) ([]ReportSpan, []RegistryHour, RegistryFigures) {
	var obs []PowerInterval
	for _, iv := range intervals {
		if iv.Basis == BasisDeclared {
			continue
		}
		if iv.Start.Before(from) {
			iv.Start = from
		}
		if iv.End.After(to) {
			iv.End = to
		}
		if iv.End.After(iv.Start) {
			obs = append(obs, iv)
		}
	}
	sort.SliceStable(obs, func(i, j int) bool { return obs[i].Start.Before(obs[j].Start) })

	var spans []ReportSpan
	add := func(sp ReportSpan) {
		if !sp.To.After(sp.From) {
			return
		}
		if n := len(spans); n > 0 && spans[n-1].Value == sp.Value && spans[n-1].Assumed == sp.Assumed && spans[n-1].To.Equal(sp.From) {
			spans[n-1].To = sp.To
			return
		}
		spans = append(spans, sp)
	}
	cursor := from
	for _, iv := range obs {
		if iv.Start.After(cursor) {
			add(ReportSpan{Value: StatusUp, From: cursor, To: iv.Start, Assumed: true})
		}
		start := iv.Start
		if start.Before(cursor) {
			start = cursor
		}
		value := StatusUp
		if iv.State == StateOutage {
			value = StatusDown
		}
		add(ReportSpan{Value: value, From: start, To: iv.End})
		if iv.End.After(cursor) {
			cursor = iv.End
		}
	}
	if to.After(cursor) {
		add(ReportSpan{Value: StatusUp, From: cursor, To: to, Assumed: true})
	}

	f := RegistryFigures{}
	if to.After(from) {
		f.WindowMinutes = int(to.Sub(from) / time.Minute)
	}
	var down, restoredDown, assumed time.Duration
	restored := 0
	for _, sp := range spans {
		d := sp.To.Sub(sp.From)
		switch {
		case sp.Value == StatusDown:
			down += d
			f.Outages++
			if sp.To.Before(to) {
				restoredDown += d
				restored++
			}
		case sp.Assumed:
			assumed += d
		}
	}
	f.DowntimeMinutes = int(down / time.Minute)
	f.AssumedMinutes = int(assumed / time.Minute)
	if restored > 0 {
		m := restoredDown.Minutes() / float64(restored)
		f.MTTRMinutes = &m
	}
	if f.WindowMinutes > 0 {
		a := 100 * float64(f.WindowMinutes-f.DowntimeMinutes) / float64(f.WindowMinutes)
		f.AvailabilityPercent = &a
	}

	hours := make([]RegistryHour, 24)
	for h := 0; h < 24; h++ {
		hs := from.Add(time.Duration(h) * time.Hour)
		he := hs.Add(time.Hour)
		hours[h].Hour = h
		if !hs.Before(to) {
			continue
		}
		if he.After(to) {
			he = to
		}
		var dm time.Duration
		for _, sp := range spans {
			if sp.Value != StatusDown {
				continue
			}
			a, b := sp.From, sp.To
			if a.Before(hs) {
				a = hs
			}
			if b.After(he) {
				b = he
			}
			if b.After(a) {
				dm += b.Sub(a)
			}
		}
		hours[h].DownMinutes = int(dm / time.Minute)
		switch {
		case dm == 0:
			hours[h].Status = StatusUp
		case dm >= he.Sub(hs):
			hours[h].Status = StatusDown
		default:
			hours[h].Status = "mixed"
		}
	}
	return spans, hours, f
}
