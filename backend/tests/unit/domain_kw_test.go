package unit

import (
	"math"
	"math/rand/v2"
	"testing"
	"time"

	"coloplus-backend/internal/domain"
)

// A full simulated day at the default 15 minutes: 96 readings, every one inside its period's range, never
// the same as the one before, higher at peak than overnight, and the amps and
// the energy follow the stated formulas.
func TestKW_OneDayStaysInRangeAndFollowsTheSchedule(t *testing.T) {
	bands := map[domain.OperatingPeriod]domain.PowerBand{
		domain.PeriodOvernight: {Period: domain.PeriodOvernight, MinKW: 2, MaxKW: 3},
		domain.PeriodRampUp:    {Period: domain.PeriodRampUp, MinKW: 2.8, MaxKW: 4.2},
		domain.PeriodPeak:      {Period: domain.PeriodPeak, MinKW: 3.5, MaxKW: 8},
		domain.PeriodTraffic:   {Period: domain.PeriodTraffic, MinKW: 3.1, MaxKW: 6.2},
		domain.PeriodCooldown:  {Period: domain.PeriodCooldown, MinKW: 2.1, MaxKW: 4},
	}
	hours := 0
	for _, p := range domain.OperatingPeriods {
		hours += p.Hours()
	}
	if hours != 24 {
		t.Fatalf("the five periods cover %d hours, want 24", hours)
	}

	rng := rand.New(rand.NewPCG(7, 11))
	var prev *float64
	sum := map[domain.OperatingPeriod]float64{}
	count := map[domain.OperatingPeriod]int{}
	n, kwh := 0, 0.0
	day := time.Date(2026, 12, 1, 0, 0, 0, 0, lagos)
	for slot := day; slot.Before(day.AddDate(0, 0, 1)); slot = slot.Add(domain.DefaultPowerInterval) {
		spec, pos := domain.PeriodAt(slot)
		b := bands[spec.Period]
		kw := domain.NextKW(b, pos, prev, rng.Float64)
		if kw < b.MinKW || kw > b.MaxKW {
			t.Fatalf("%s: %.2f kW is outside %.2f to %.2f", slot.Format("15:04"), kw, b.MinKW, b.MaxKW)
		}
		if prev != nil && kw == *prev {
			t.Fatalf("%s: the same reading twice in a row (%.2f)", slot.Format("15:04"), kw)
		}
		sum[spec.Period] += kw
		count[spec.Period]++
		kwh += domain.EnergyKWh(kw, 15)
		n++
		v := kw
		prev = &v
	}
	if n != 96 {
		t.Fatalf("readings in a day = %d, want 96", n)
	}
	// Peak leans high within its range and overnight leans low.
	peak := (sum[domain.PeriodPeak]/float64(count[domain.PeriodPeak]) - 3.5) / (8 - 3.5)
	night := (sum[domain.PeriodOvernight]/float64(count[domain.PeriodOvernight]) - 2) / (3 - 2)
	if peak <= night {
		t.Fatalf("peak sits at %.2f of its range and overnight at %.2f: peak should be higher", peak, night)
	}
	if kwh < 24*2 || kwh > 24*8 {
		t.Fatalf("a day's energy %.1f kWh is outside what the ranges allow", kwh)
	}

	// The conversions, against the reference table: 2.00 kW is 41.67 A, 8.00 kW is 166.67 A.
	if a := domain.AmpsFor(2, 48); a != 41.67 {
		t.Fatalf("2 kW = %v A, want 41.67", a)
	}
	if a := domain.AmpsFor(8, 48); a != 166.67 {
		t.Fatalf("8 kW = %v A, want 166.67", a)
	}
	for _, c := range []struct {
		up   int
		want float64
	}{{5, 0.5}, {15, 1.5}, {60, 6}, {1440, 144}} {
		if e := domain.EnergyKWh(6, c.up); math.Abs(e-c.want) > 1e-9 {
			t.Fatalf("6 kW for %d minutes = %v kWh, want %v", c.up, e, c.want)
		}
	}

	// All five periods are required, once each.
	if len(domain.ValidatePowerProfile([]domain.PowerBand{bands[domain.PeriodPeak]})) == 0 {
		t.Fatal("a profile with one period was accepted")
	}
}

// The three options for how often a reading is made line up with the clock, and
// a once-a-day reading is the average of the day's hours, inside the day's range
// and never the same as the day before.
func TestKW_IntervalsAndTheDailyReading(t *testing.T) {
	at := time.Date(2026, 12, 1, 14, 37, 20, 0, lagos)
	for _, c := range []struct {
		every time.Duration
		start string
		next  string
	}{
		{15 * time.Minute, "14:30", "14:45"},
		{time.Hour, "14:00", "15:00"},
		{24 * time.Hour, "00:00", "00:00"},
	} {
		s := domain.SlotStart(at, c.every, lagos)
		if s.Format("15:04") != c.start || domain.NextSlot(s, c.every, lagos).Format("15:04") != c.next {
			t.Fatalf("%v: slot %s, next %s", c.every, s.Format("15:04"), domain.NextSlot(s, c.every, lagos).Format("15:04"))
		}
		if domain.PrevSlot(s, c.every, lagos).Add(c.every).Sub(s) != 0 && c.every < 24*time.Hour {
			t.Fatalf("%v: the slot before does not end where this one starts", c.every)
		}
	}
	if _, ok := domain.ParsePowerInterval("5m"); ok {
		t.Fatal("5m is not an option")
	}

	bands := []domain.PowerBand{
		{Period: domain.PeriodOvernight, MinKW: 2, MaxKW: 3}, {Period: domain.PeriodRampUp, MinKW: 2.8, MaxKW: 4.2},
		{Period: domain.PeriodPeak, MinKW: 3.5, MaxKW: 8}, {Period: domain.PeriodTraffic, MinKW: 3.1, MaxKW: 6.2},
		{Period: domain.PeriodCooldown, MinKW: 2.1, MaxKW: 4},
	}
	rng := rand.New(rand.NewPCG(3, 5))
	var prev *float64
	for i := 0; i < 200; i++ {
		kw, lo, hi, ok := domain.DailyKW(bands, prev, rng.Float64)
		if !ok || kw < lo || kw > hi || (prev != nil && kw == *prev) {
			t.Fatalf("daily reading %d: %.2f in [%.2f, %.2f] (ok %v), previous %v", i, kw, lo, hi, ok, prev)
		}
		prev = &kw
	}
}
