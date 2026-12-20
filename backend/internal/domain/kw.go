package domain

import (
	"fmt"
	"math"
	"time"
)

// The kW model (DECISIONS 101): five standard operating periods, a site owner's
// minimum and maximum kW for each, one generated reading every five minutes, and
// the amps and the energy worked out from the reading. Nothing here is metered.

// OperatingPeriod is one of the five standard parts of the day. The names, the
// hours and the lengths are fixed by the system; a site owner only sets the kW
// range of each.
type OperatingPeriod string

const (
	PeriodOvernight OperatingPeriod = "overnight"
	PeriodRampUp    OperatingPeriod = "ramp_up"
	PeriodPeak      OperatingPeriod = "peak"
	PeriodTraffic   OperatingPeriod = "traffic"
	PeriodCooldown  OperatingPeriod = "cooldown"
)

// PeriodSpec is a period's fixed place in the day, in local (Africa/Lagos) hours.
// EndHour 24 is midnight.
type PeriodSpec struct {
	Period    OperatingPeriod
	Label     string
	StartHour int
	EndHour   int
}

// Hours is how long the period lasts.
func (p PeriodSpec) Hours() int { return p.EndHour - p.StartHour }

// OperatingPeriods is the standard schedule, in day order.
var OperatingPeriods = []PeriodSpec{
	{PeriodOvernight, "Overnight", 0, 7},
	{PeriodRampUp, "Ramp-up", 7, 11},
	{PeriodPeak, "Peak", 11, 17},
	{PeriodTraffic, "Traffic", 17, 21},
	{PeriodCooldown, "Cooldown", 21, 24},
}

const (
	// PowerSlot is how often a reading is made.
	PowerSlot = 5 * time.Minute
	// PowerSlotsPerDay is 12 an hour, 288 for a whole day.
	PowerSlotsPerDay = 288
	// DefaultAmpsDivisor turns kW into amps: amps = kW x 1000 / 48.
	DefaultAmpsDivisor = 48.0
	// maxSiteKW bounds a range, so a typing slip cannot be saved.
	maxSiteKW = 1000.0
)

// Where a reading came from. Only generated readings exist today.
const (
	ReadingGenerated = "generated"
	ReadingMetered   = "metered"
)

// PeriodAt returns the period a local time falls in and how far through the
// period it is (0 at its start, just under 1 at its end).
func PeriodAt(local time.Time) (PeriodSpec, float64) {
	minutes := local.Hour()*60 + local.Minute()
	for _, p := range OperatingPeriods {
		if minutes >= p.StartHour*60 && minutes < p.EndHour*60 {
			return p, float64(minutes-p.StartHour*60) / float64(p.Hours()*60)
		}
	}
	return OperatingPeriods[len(OperatingPeriods)-1], 1
}

// PowerBand is a site's minimum and maximum kW for one period.
type PowerBand struct {
	Period OperatingPeriod
	MinKW  float64
	MaxKW  float64
}

// ValidatePowerProfile checks a site's ranges: every one of the five periods
// exactly once, 0 <= minimum <= maximum <= 1000 kW. It returns every problem.
func ValidatePowerProfile(bands []PowerBand) []string {
	var problems []string
	seen := map[OperatingPeriod]bool{}
	for _, b := range bands {
		label := string(b.Period)
		known := false
		for _, p := range OperatingPeriods {
			if p.Period == b.Period {
				label, known = p.Label, true
			}
		}
		if !known {
			problems = append(problems, fmt.Sprintf("%q is not an operating period", b.Period))
			continue
		}
		if seen[b.Period] {
			problems = append(problems, label+" is given twice")
		}
		seen[b.Period] = true
		switch {
		case b.MinKW < 0 || b.MaxKW < 0:
			problems = append(problems, label+": kW cannot be negative")
		case b.MinKW > b.MaxKW:
			problems = append(problems, label+": the minimum kW cannot be more than the maximum")
		case b.MaxKW > maxSiteKW:
			problems = append(problems, fmt.Sprintf("%s: the maximum kW cannot be more than %g", label, maxSiteKW))
		}
	}
	for _, p := range OperatingPeriods {
		if !seen[p.Period] {
			problems = append(problems, p.Label+": set the minimum and maximum kW")
		}
	}
	return problems
}

// PowerReading is one generated reading. The range and the amps divisor used are
// kept with it, so changing either later never rewrites the past.
type PowerReading struct {
	SiteID      string
	At          time.Time // the start of its five-minute slot
	Period      OperatingPeriod
	KW          float64
	Amps        float64
	KWh         float64
	RangeMin    float64
	RangeMax    float64
	AmpsDivisor float64
	Source      string
}

// AmpsFor is the one place kW becomes amps: kW x 1000 / divisor, to 2 places.
func AmpsFor(kw, divisor float64) float64 { return round(kw*1000/divisor, 2) }

// EnergyKWh is the energy of one five-minute reading: kW x 5 / 60. A day's
// energy is always the sum of these, never worked out on its own.
func EnergyKWh(kw float64) float64 { return round(kw*5/60, 6) }

// round rounds half up. The small nudge stops a value that is exactly halfway
// in decimal (63.125) but a hair under it in binary from rounding down, so the
// stored figures always match the formulas worked out exactly.
func round(v float64, places int) float64 {
	f := math.Pow(10, float64(places))
	return math.Round(v*f+1e-6) / f
}

// RoundKWh is how a day's energy is shown: three decimals.
func RoundKWh(v float64) float64 { return round(v, 3) }

// RoundKW is how a kW value is stored: two decimals.
func RoundKW(v float64) float64 { return round(v, 2) }

// targetFraction is where in its range a period leans, from 0 (the minimum) to 1
// (the maximum): low overnight, climbing through ramp-up, highest at peak, a
// little lower in the evening traffic and easing off again at cooldown. Where a
// period joins the next the two lean the same way, so the change is smooth.
func targetFraction(p OperatingPeriod, pos float64) float64 {
	switch p {
	case PeriodOvernight:
		return 0.25
	case PeriodRampUp:
		return 0.30 + 0.40*pos
	case PeriodPeak:
		return 0.75
	case PeriodTraffic:
		return 0.65
	default: // cooldown
		return 0.60 - 0.30*pos
	}
}

// NextKW draws the next reading for a site: it leans towards the period's
// target, moves only part of the way from the previous reading (so the line is
// smooth, not a jump every five minutes), adds a little noise, never leaves the
// band, and is never exactly the same as the reading before it. uniform returns
// a number in [0, 1).
func NextKW(band PowerBand, pos float64, prev *float64, uniform func() float64) float64 {
	lo, hi := RoundKW(band.MinKW), RoundKW(band.MaxKW)
	if hi <= lo {
		return lo
	}
	span := hi - lo
	target := lo + span*targetFraction(band.Period, pos)
	noise := normal(uniform) * 0.07 * span
	v := target + normal(uniform)*0.03*span
	if prev != nil {
		p := math.Min(math.Max(*prev, lo), hi)
		v = p + 0.35*(target-p) + noise
	}
	v = RoundKW(math.Min(math.Max(v, lo), hi))
	if prev != nil && v == RoundKW(*prev) {
		const step = 0.01
		switch {
		case v+step > hi:
			v = RoundKW(v - step)
		case v-step < lo:
			v = RoundKW(v + step)
		case uniform() < 0.5:
			v = RoundKW(v + step)
		default:
			v = RoundKW(v - step)
		}
	}
	return v
}

// normal turns uniform draws into a standard normal one (Box-Muller).
func normal(uniform func() float64) float64 {
	u1, u2 := uniform(), uniform()
	if u1 < 1e-12 {
		u1 = 1e-12
	}
	return math.Sqrt(-2*math.Log(u1)) * math.Cos(2*math.Pi*u2)
}
