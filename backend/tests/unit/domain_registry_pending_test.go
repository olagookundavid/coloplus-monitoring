package unit

import (
	"testing"
	"time"

	"coloplus-backend/internal/domain"
)

// A pending confirmation counts as up for every figure, and confirming it adds a
// DOWN at the same moment: the time down runs from the first mark, the two
// entries leave no zero-length stretch, and the hours before the confirmation
// read as pending, not up and not down.
func TestRegistry_PendingConfirmationCountsAsUpUntilItsDownAtTheSameMoment(t *testing.T) {
	loc := time.FixedZone("WAT", 3600)
	day := time.Date(2026, 12, 1, 0, 0, 0, 0, loc)
	at := func(h, m int) time.Time { return day.Add(time.Duration(h)*time.Hour + time.Duration(m)*time.Minute) }
	pend := regEvent(domain.TrackStatus, domain.StatusPendingConfirmation, at(10, 30))
	down := regEvent(domain.TrackStatus, domain.StatusDown, at(10, 30))
	down.EnteredAt = at(11, 15) // entered later, effective from the first mark
	up := regEvent(domain.TrackStatus, domain.StatusUp, at(12, 0))
	end := day.Add(24 * time.Hour)

	// Only pending so far: not an outage, not a minute down.
	f := domain.RegistryDayFigures([]domain.RegistryEvent{pend}, day, at(11, 0))
	if f.DowntimeMinutes != 0 || f.Outages != 0 {
		t.Fatalf("pending counted as down: %+v", f)
	}
	if h := domain.RegistryHours([]domain.RegistryEvent{pend}, day, at(11, 0)); h[10].Status != domain.StatusPendingConfirmation || h[9].Status != domain.StatusUp {
		t.Fatalf("hour cells = %v", h[9:11])
	}

	// Confirmed and restored: down from the first mark to the UP, one outage, no empty stretch.
	all := []domain.RegistryEvent{pend, down, up}
	f = domain.RegistryDayFigures(all, day, end)
	if f.DowntimeMinutes != 90 || f.Outages != 1 || f.RestoredOutages != 1 || f.MTTRMinutes == nil || *f.MTTRMinutes != 90 {
		t.Fatalf("figures = %+v", f)
	}
	for _, sp := range domain.RegistrySpans(all, domain.TrackStatus, day, end) {
		if !sp.To.After(sp.From) {
			t.Fatalf("zero-length span %+v", sp)
		}
	}
	if h := domain.RegistryHours(all, day, end); h[10].Status != domain.StatusDown && h[10].Status != "mixed" {
		t.Fatalf("the hour of the confirmation should show the outage: %v", h[10])
	}

	// A DOWN cannot be entered while one is waiting, in either direction of time.
	if msg := domain.ConflictWith([]domain.RegistryEvent{pend}, domain.TrackStatus, domain.StatusDown, at(11, 0), loc); msg == "" {
		t.Fatal("a DOWN after a pending confirmation should be refused")
	}
	if msg := domain.ConflictWith([]domain.RegistryEvent{pend}, domain.TrackStatus, domain.StatusDown, at(10, 0), loc); msg == "" {
		t.Fatal("a DOWN before a pending confirmation should be refused")
	}
	if msg := domain.ConflictWith([]domain.RegistryEvent{pend}, domain.TrackStatus, domain.StatusUp, at(11, 0), loc); msg != "" {
		t.Fatalf("an UP clears it: %s", msg)
	}
}
