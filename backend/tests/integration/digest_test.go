package integration

import (
	"context"
	"strings"
	"testing"
	"time"

	"coloplus-backend/internal/domain"
)

// The weekly digest goes to each person once a week, shows only what their own
// screen shows, and stops when they turn it off.
func TestDigest_OncePerWeekScopedAndOptOut(t *testing.T) {
	w := newWorkflow(t)
	// The job writes for every user in the shared test database; clear those
	// rows so they cannot crowd out other tests' mail.
	clear := func() { w.exec(`DELETE FROM notifications WHERE kind = 'digest.weekly'`) }
	clear()
	t.Cleanup(clear)
	w.exec(`UPDATE sites SET consumption_lph = 1, tank_capacity_litres = 2000 WHERE id = $1`, w.site)
	offEmail, _ := w.seedUser(domain.RoleSupervisor, w.site)
	off := w.login(offEmail)
	w.expect(w.call("PUT", "/api/v1/digest/preference", map[string]any{"weekly": false}, off), 200)
	if got := w.expect(w.call("GET", "/api/v1/digest/preference", nil, off), 200); got.str("weekly") != "false" {
		t.Fatalf("preference = %s", got.Raw)
	}

	mails := func(addr string) []string {
		t.Helper()
		rows, err := w.pool.Query(context.Background(), `SELECT subject || E'\n' || body FROM notifications WHERE recipient = $1 AND kind = 'digest.weekly'`, addr)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var out []string
		for rows.Next() {
			var m string
			if err := rows.Scan(&m); err != nil {
				t.Fatal(err)
			}
			out = append(out, m)
		}
		return out
	}

	for i := 0; i < 2; i++ { // the second run must add nothing
		if _, err := w.digest.SendWeekly(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	if n := len(mails(w.supEmail)); n != 1 {
		t.Fatalf("supervisor got %d digests, want exactly 1", n)
	}
	if n := len(mails(offEmail)); n != 0 {
		t.Fatalf("someone who turned it off still got %d", n)
	}
	if n := len(mails("nobody@coloplus.example")); n != 0 {
		t.Fatal("no address should have received this")
	}

	staff, customer := mails(w.supEmail)[0], mails(w.airEmail)
	if len(customer) != 1 {
		t.Fatalf("customer got %d digests, want 1", len(customer))
	}
	// Up is up (DECISIONS 085): neither email talks about assumed or unconfirmed
	// time; the customer is never told about fuel or internal incident figures.
	if !strings.Contains(staff, "Availability:") || strings.Contains(strings.ToLower(staff), "assum") || strings.Contains(staff, "Confirmed by reports") {
		t.Fatalf("the staff figures must state availability without any assumed or confirmed wording:\n%s", staff)
	}
	if strings.Contains(strings.ToLower(customer[0]), "assum") || strings.Contains(customer[0], "without an approved report") {
		t.Fatalf("the customer's digest talks about assumed or unreported time:\n%s", customer[0])
	}
	if strings.Contains(customer[0], "critical") || strings.Contains(customer[0], "Fuel") {
		t.Fatalf("the customer's digest shows staff-only information:\n%s", customer[0])
	}
}

// The weekly email lists last week's outages from the registry with the cause
// and the incident reference. The customer's copy names only the component and
// never mentions fuel or the generator; unreported time is called assumed.
func TestDigest_ListsRegistryOutagesAndKeepsStaffDetailFromTheCustomer(t *testing.T) {
	w := newWorkflow(t)
	clear := func() { w.exec(`DELETE FROM notifications WHERE kind = 'digest.weekly'`) }
	clear()
	t.Cleanup(clear)
	w.exec(`UPDATE sites SET consumption_lph = 1, tank_capacity_litres = 2000 WHERE id = $1`, w.site)

	lagos, _ := time.LoadLocation("Africa/Lagos")
	today := time.Now().In(lagos)
	monday := time.Date(today.Year(), today.Month(), today.Day()-((int(today.Weekday())+6)%7), 0, 0, 0, 0, lagos)
	wed := monday.AddDate(0, 0, -7+2)
	at := func(h int) string {
		return time.Date(wed.Year(), wed.Month(), wed.Day(), h, 0, 0, 0, lagos).UTC().Format(time.RFC3339)
	}

	// Entered long after the fact, so a supervisor who did not enter it approves it.
	events := "/api/v1/sites/" + w.site + "/registry/events"
	down := w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "down", "occurred_at": at(10), "reason_code": "rect_tripped"}, w.reporter), 201)
	w.expect(w.call("POST", "/api/v1/registry/events/"+down.str("event", "id")+"/approve", nil, w.supervisor), 200)
	up := w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "up", "occurred_at": at(12)}, w.reporter), 201)
	w.expect(w.call("POST", "/api/v1/registry/events/"+up.str("event", "id")+"/approve", nil, w.supervisor), 200)

	if _, err := w.digest.SendWeekly(context.Background()); err != nil {
		t.Fatal(err)
	}
	mail := func(addr string) string {
		t.Helper()
		var m string
		if err := w.pool.QueryRow(context.Background(), `SELECT subject || E'\n' || body FROM notifications WHERE recipient = $1 AND kind = 'digest.weekly'`, addr).Scan(&m); err != nil {
			t.Fatalf("no digest for %s: %v", addr, err)
		}
		return m
	}
	staff, customer := mail(w.supEmail), mail(w.airEmail)
	if !strings.Contains(staff, "INC-") || !strings.Contains(staff, "Rectifier tripped") || !strings.Contains(staff, "2.0 hours") {
		t.Fatalf("the staff email should list the outage with its cause, reference and length:\n%s", staff)
	}
	if !strings.Contains(customer, "INC-") || !strings.Contains(customer, "Rectifier") || strings.Contains(customer, "tripped") {
		t.Fatalf("the customer email should name only the component:\n%s", customer)
	}
	for _, leak := range []string{"enerator", "Fuel", "critical"} {
		if strings.Contains(customer, leak) {
			t.Fatalf("the customer email mentions %q:\n%s", leak, customer)
		}
	}
	if strings.Contains(strings.ToLower(customer), "assum") {
		t.Fatalf("the customer email talks about assumed time:\n%s", customer)
	}
}
