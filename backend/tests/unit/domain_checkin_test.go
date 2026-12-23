package unit

import (
	"testing"
	"time"

	"coloplus-backend/internal/domain"
)

func checkin(from, to, entered time.Time) domain.Checkin {
	return domain.Checkin{CoversFrom: from, CoversTo: to, EnteredAt: entered, State: domain.EventActive}
}

// The owner's example (DECISIONS 106): last tracked at midnight, "up" tapped at
// 08:00, the site was down 08:30 to 09:00 (entered at 09:05), "up" tapped again at
// 10:00. Time inside a check-in is verified, a reported outage inside it counts as
// known, and the slots are told apart: updated as it happened (actual), filled
// after the fact the same day (late) and filled only on a later day (missed).
func TestCheckin_VerifiedTimeAndSlotsFollowTheOwnersExample(t *testing.T) {
	loc := time.FixedZone("WAT", 3600)
	day := time.Date(2026, 12, 1, 0, 0, 0, 0, loc)
	at := func(h, m int) time.Time { return day.Add(time.Duration(h)*time.Hour + time.Duration(m)*time.Minute) }
	gap := 4 * time.Hour

	down := regEvent(domain.TrackStatus, domain.StatusDown, at(8, 30))
	down.EnteredAt = at(9, 5) // entered after the fact
	up := regEvent(domain.TrackStatus, domain.StatusUp, at(9, 0))
	up.EnteredAt = at(9, 5)
	events := []domain.RegistryEvent{down, up}
	checks := []domain.Checkin{
		checkin(at(0, 0), at(8, 0), at(8, 0)),
		checkin(at(8, 0), at(10, 0), at(10, 0)),
	}

	// Noon: 600 of 720 minutes are vouched for. 10:00 to 12:00 is not, and still reads UP.
	f := domain.Compliance(events, checks, at(0, 0), at(12, 0), gap, loc)
	if f.EligibleMinutes != 720 || f.VerifiedMinutes != 600 || f.UnverifiedMinutes != 120 {
		t.Fatalf("minutes = %+v", f)
	}
	// 00-04 was only covered by the 08:00 tap (late); 04-08 and 08-12 were updated as they happened.
	if f.Expected != 3 || f.Actual != 2 || f.Late != 1 || f.Missed != 0 || f.Missing() != 1 {
		t.Fatalf("slots = %+v", f)
	}
	if f.CompliancePercent == nil || int(*f.CompliancePercent*100) != 6666 {
		t.Fatalf("compliance = %v", f.CompliancePercent)
	}
	// The outage is on the record, so its minutes are known even with no check-in over them.
	if got := domain.VerifiedMinutes(events, nil, at(8, 0), at(10, 0)); got != 30 {
		t.Fatalf("reported downtime alone = %d minutes verified, want 30", got)
	}

	// A voided check-in covers nothing.
	voided := checks[0]
	voided.State = domain.EventVoided
	if got := domain.VerifiedMinutes(nil, []domain.Checkin{voided}, at(0, 0), at(12, 0)); got != 0 {
		t.Fatalf("voided check-in verified %d minutes", got)
	}

	// A gap found and filled only the next day is missed, not late.
	next := day.Add(24 * time.Hour)
	d2 := []domain.Checkin{
		checkin(next, next.Add(20*time.Hour), next.Add(20*time.Hour)),                                                 // live at 20:00
		checkin(next.Add(20*time.Hour), next.Add(24*time.Hour+10*time.Minute), next.Add(24*time.Hour+10*time.Minute)), // found at 00:10 the day after
	}
	f = domain.Compliance(nil, d2, next, next.Add(24*time.Hour), gap, loc)
	if f.Expected != 6 || f.Actual != 1 || f.Late != 4 || f.Missed != 1 {
		t.Fatalf("next-day slots = %+v", f)
	}
	// Nothing reported at all is missed too.
	if f := domain.Compliance(nil, nil, next, next.Add(24*time.Hour), gap, loc); f.Missed != 6 || f.VerifiedMinutes != 0 {
		t.Fatalf("an untracked day = %+v", f)
	}

	// A site down from 00:30 to 13:00, both entered as they happened: nobody can
	// check a down site in, so 04-08 and 08-12 are not expected. 00-04 and 12-16
	// hold the live entries; 16-24 nobody updated.
	d3 := next.Add(24 * time.Hour)
	longDown := regEvent(domain.TrackStatus, domain.StatusDown, d3.Add(30*time.Minute))
	longDown.EnteredAt = longDown.OccurredAt
	backUp := regEvent(domain.TrackStatus, domain.StatusUp, d3.Add(13*time.Hour))
	backUp.EnteredAt = backUp.OccurredAt
	f = domain.Compliance([]domain.RegistryEvent{longDown, backUp}, nil, d3, d3.Add(24*time.Hour), gap, loc)
	if f.Down != 2 || f.Expected != 4 || f.Actual != 2 || f.Missed != 2 {
		t.Fatalf("slots around a long outage = %+v", f)
	}
}

// A check-in starts where the last one ended, the first starts at the beginning of
// that local day, one cannot vouch for more than 48 hours, and time already
// tracked cannot be tracked twice.
func TestCheckin_SpanRunsFromTheLastOneAndIsCapped(t *testing.T) {
	loc := time.FixedZone("WAT", 3600)
	day := time.Date(2026, 12, 1, 0, 0, 0, 0, loc)
	at := func(h int) time.Time { return day.Add(time.Duration(h) * time.Hour) }

	if from, clamped, ok := domain.CheckinSpan(nil, at(8), loc); !ok || clamped || !from.Equal(at(0)) {
		t.Fatalf("first check-in starts %v clamped=%v ok=%v, want local midnight", from, clamped, ok)
	}
	last := at(8)
	if from, clamped, ok := domain.CheckinSpan(&last, at(10), loc); !ok || clamped || !from.Equal(at(8)) {
		t.Fatalf("next check-in starts %v clamped=%v ok=%v, want where the last ended", from, clamped, ok)
	}
	if _, _, ok := domain.CheckinSpan(&last, at(8), loc); ok {
		t.Fatal("a time already tracked was accepted")
	}
	if from, clamped, ok := domain.CheckinSpan(&last, at(8+72), loc); !ok || !clamped || !from.Equal(at(8+72).Add(-domain.MaxCheckinSpan)) {
		t.Fatalf("a 72-hour span: from %v clamped=%v ok=%v, want cut to 48 hours", from, clamped, ok)
	}
}
