package domain

import "time"

// The power consumption report (DECISIONS 107) groups the existing kW
// readings into a person-chosen interval -- a display grouping, never a
// system reading interval. 15m/1h/1d share their bucket boundaries with the
// reading-interval slots in kw.go; 1w and 1mo are new, coarser groupings a
// reading is never made at.

// BreakdownOption is one grouping a person can ask a report in.
type BreakdownOption struct {
	Every   string
	Label   string
	MaxDays int
}

// BreakdownOptions are the five choices, finest first. MaxDays is the most
// days a report in that grouping may span (the spec's own limits).
var BreakdownOptions = []BreakdownOption{
	{"15m", "Every 15 minutes", 7},
	{"1h", "Every hour", 31},
	{"1d", "Every day", 366},
	{"1w", "Every week (Monday to Sunday)", 366},
	{"1mo", "Every calendar month", 731},
}

// ValidBreakdownEvery reports whether v is one of the five choices.
func ValidBreakdownEvery(v string) bool {
	_, ok := BreakdownOptionByCode(v)
	return ok
}

// BreakdownOptionByCode finds one of the five choices by its code.
func BreakdownOptionByCode(every string) (BreakdownOption, bool) {
	for _, o := range BreakdownOptions {
		if o.Every == every {
			return o, true
		}
	}
	return BreakdownOption{}, false
}

// BreakdownFineness is the shortest span a grouping's own buckets can be: the
// bucket's own duration for 15m/1h/1d, and a day -- the coarsest a reading
// interval can be -- for 1w/1mo, which are always coarser than any reading.
// A reading made at a coarser interval than this cannot be attributed to one
// bucket of the grouping, whichever bucket it would otherwise fall in.
func BreakdownFineness(every string) time.Duration {
	switch every {
	case "15m":
		return 15 * time.Minute
	case "1h":
		return time.Hour
	default: // 1d, 1w, 1mo
		return 24 * time.Hour
	}
}

// BreakdownAvailable reports whether a grouping is not finer than readings
// are made: grey it out otherwise.
func BreakdownAvailable(every string, readingInterval time.Duration) bool {
	return readingInterval <= BreakdownFineness(every)
}

// PickBreakdownEvery is the finest grouping, in order, that is available and
// whose MaxDays covers the range; ok is false when none does (the range is
// too long even for a calendar month).
func PickBreakdownEvery(days int, readingInterval time.Duration) (every string, ok bool) {
	for _, o := range BreakdownOptions {
		if BreakdownAvailable(o.Every, readingInterval) && days <= o.MaxDays {
			return o.Every, true
		}
	}
	return "", false
}

// BreakdownBucketStart is the start of the bucket of the given grouping that
// holds t, in loc. 15m/1h/1d share the reading-interval slots in kw.go.
func BreakdownBucketStart(t time.Time, every string, loc *time.Location) time.Time {
	switch every {
	case "15m":
		return SlotStart(t, 15*time.Minute, loc)
	case "1h":
		return SlotStart(t, time.Hour, loc)
	case "1d":
		return SlotStart(t, 24*time.Hour, loc)
	case "1w":
		return WeekStartMonday(t, loc)
	default: // 1mo
		return MonthStartLocal(t, loc)
	}
}

// BreakdownNextBucket is the start of the bucket after the one that starts
// at start, of the given grouping.
func BreakdownNextBucket(start time.Time, every string, loc *time.Location) time.Time {
	switch every {
	case "15m":
		return NextSlot(start, 15*time.Minute, loc)
	case "1h":
		return NextSlot(start, time.Hour, loc)
	case "1d":
		return NextSlot(start, 24*time.Hour, loc)
	case "1w":
		return NextWeek(start, loc)
	default: // 1mo
		return NextMonthLocal(start, loc)
	}
}

// WeekStartMonday is the Monday 00:00 local of the week that holds t.
func WeekStartMonday(t time.Time, loc *time.Location) time.Time {
	local := t.In(loc)
	y, m, d := local.Date()
	midnight := time.Date(y, m, d, 0, 0, 0, 0, loc)
	// time.Weekday: Sunday=0 .. Saturday=6; Monday=1. Days since Monday:
	offset := (int(midnight.Weekday()) + 6) % 7
	return midnight.AddDate(0, 0, -offset)
}

// NextWeek is the Monday a week after start.
func NextWeek(start time.Time, loc *time.Location) time.Time {
	return start.In(loc).AddDate(0, 0, 7)
}

// MonthStartLocal is the first of the calendar month that holds t, local time.
func MonthStartLocal(t time.Time, loc *time.Location) time.Time {
	y, m, _ := t.In(loc).Date()
	return time.Date(y, m, 1, 0, 0, 0, 0, loc)
}

// NextMonthLocal is the first of the calendar month after start.
func NextMonthLocal(start time.Time, loc *time.Location) time.Time {
	return start.In(loc).AddDate(0, 1, 0)
}
