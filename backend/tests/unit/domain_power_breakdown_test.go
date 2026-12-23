package unit

import (
	"testing"
	"time"

	"coloplus-backend/internal/domain"
)

func TestPowerBreakdown_WeekStartIsMondayAcrossAYearBoundary(t *testing.T) {
	// Thursday 1 January 2026; its week started Monday 29 December 2025.
	thu := time.Date(2026, 1, 1, 10, 0, 0, 0, lagos)
	want := time.Date(2025, 12, 29, 0, 0, 0, 0, lagos)
	got := domain.WeekStartMonday(thu, lagos)
	if !got.Equal(want) {
		t.Fatalf("WeekStartMonday(%v) = %v, want %v", thu, got, want)
	}
	// A Monday is its own week start.
	mon := time.Date(2025, 12, 29, 23, 0, 0, 0, lagos)
	if got := domain.WeekStartMonday(mon, lagos); !got.Equal(want) {
		t.Fatalf("WeekStartMonday(%v) = %v, want %v", mon, got, want)
	}
	next := domain.NextWeek(want, lagos)
	wantNext := time.Date(2026, 1, 5, 0, 0, 0, 0, lagos)
	if !next.Equal(wantNext) {
		t.Fatalf("NextWeek(%v) = %v, want %v", want, next, wantNext)
	}
}

func TestPowerBreakdown_MonthStartAcrossLeapFebruaryAndYearEnd(t *testing.T) {
	midFeb := time.Date(2024, 2, 20, 12, 0, 0, 0, lagos) // 2024 is a leap year
	feb := domain.MonthStartLocal(midFeb, lagos)
	wantFeb := time.Date(2024, 2, 1, 0, 0, 0, 0, lagos)
	if !feb.Equal(wantFeb) {
		t.Fatalf("MonthStartLocal(%v) = %v, want %v", midFeb, feb, wantFeb)
	}
	mar := domain.NextMonthLocal(feb, lagos)
	wantMar := time.Date(2024, 3, 1, 0, 0, 0, 0, lagos)
	if !mar.Equal(wantMar) {
		t.Fatalf("NextMonthLocal(%v) = %v, want %v (leap February has 29 days)", feb, mar, wantMar)
	}

	dec := domain.MonthStartLocal(time.Date(2026, 12, 15, 0, 0, 0, 0, lagos), lagos)
	jan := domain.NextMonthLocal(dec, lagos)
	wantJan := time.Date(2027, 1, 1, 0, 0, 0, 0, lagos)
	if !jan.Equal(wantJan) {
		t.Fatalf("NextMonthLocal(%v) = %v, want %v (year rolls over)", dec, jan, wantJan)
	}
}

func TestPowerBreakdown_AvailableIsGreyedOutOnlyWhenFinerThanReadings(t *testing.T) {
	cases := []struct {
		every           string
		readingInterval time.Duration
		want            bool
	}{
		{"15m", 15 * time.Minute, true},
		{"15m", time.Hour, false},
		{"15m", 24 * time.Hour, false},
		{"1h", 15 * time.Minute, true},
		{"1h", time.Hour, true},
		{"1h", 24 * time.Hour, false},
		{"1d", 24 * time.Hour, true},
		{"1w", 24 * time.Hour, true},
		{"1mo", 24 * time.Hour, true},
		{"1w", time.Hour, true},
		{"1mo", 15 * time.Minute, true},
	}
	for _, c := range cases {
		if got := domain.BreakdownAvailable(c.every, c.readingInterval); got != c.want {
			t.Errorf("BreakdownAvailable(%q, %v) = %v, want %v", c.every, c.readingInterval, got, c.want)
		}
	}
}

func TestPowerBreakdown_PickBreakdownEveryChoosesTheFinestThatFits(t *testing.T) {
	// At the finest system interval, a short range picks 15m; a longer one
	// steps up to the next option that both fits and is available.
	every, ok := domain.PickBreakdownEvery(5, 15*time.Minute)
	if !ok || every != "15m" {
		t.Fatalf("5 days at 15m interval: got (%q, %v), want (15m, true)", every, ok)
	}
	every, ok = domain.PickBreakdownEvery(20, 15*time.Minute)
	if !ok || every != "1h" {
		t.Fatalf("20 days at 15m interval: got (%q, %v), want (1h, true)", every, ok)
	}
	// At an hourly system interval, 15m is never available, so even a short
	// range skips straight to 1h.
	every, ok = domain.PickBreakdownEvery(3, time.Hour)
	if !ok || every != "1h" {
		t.Fatalf("3 days at 1h interval: got (%q, %v), want (1h, true)", every, ok)
	}
	// At a daily system interval, only 1d/1w/1mo are available.
	every, ok = domain.PickBreakdownEvery(3, 24*time.Hour)
	if !ok || every != "1d" {
		t.Fatalf("3 days at 1d interval: got (%q, %v), want (1d, true)", every, ok)
	}
	// Nothing fits a range longer than even a calendar month's own limit.
	if _, ok := domain.PickBreakdownEvery(1000, 15*time.Minute); ok {
		t.Fatalf("1000 days: want no option to fit")
	}
}

func TestPowerBreakdown_ValidBreakdownEvery(t *testing.T) {
	for _, every := range []string{"15m", "1h", "1d", "1w", "1mo"} {
		if !domain.ValidBreakdownEvery(every) {
			t.Errorf("ValidBreakdownEvery(%q) = false, want true", every)
		}
	}
	if domain.ValidBreakdownEvery("5m") {
		t.Errorf("ValidBreakdownEvery(\"5m\") = true, want false")
	}
}
