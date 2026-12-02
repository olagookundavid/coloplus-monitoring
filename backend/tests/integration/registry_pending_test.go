package integration

import (
	"context"
	"testing"
	"time"
)

// A pending confirmation is not an outage (DECISIONS 088): no incident, no
// alert, no downtime and no outage count while it waits, and it is visible to
// everyone as its own state. Confirming it with the real cause makes the site
// DOWN from the moment it was first marked, with the incident and the alert; a
// DOWN cannot be entered around it; clearing it with an UP leaves no outage.
func TestRegistry_PendingConfirmationIsNotDownUntilConfirmed(t *testing.T) {
	w := newWorkflow(t)
	ago := func(d time.Duration) time.Time { return time.Now().Add(-d).UTC().Truncate(time.Second) }
	stamp := func(t time.Time) string { return t.Format(time.RFC3339) }
	events := "/api/v1/sites/" + w.site + "/registry/events"
	count := func(kind string) int {
		var n int
		if err := w.pool.QueryRow(context.Background(), `SELECT count(*) FROM notifications WHERE kind = $1`, kind).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	// Downtime summed over yesterday and today, so the test holds at any hour.
	yesterday := time.Now().In(w.loc).AddDate(0, 0, -1).Format("2006-01-02")
	downMinutes := func() float64 {
		days := w.expect(w.call("GET", "/api/v1/sites/"+w.site+"/registry?from="+yesterday, nil, w.supervisor), 200)
		var sum float64
		for _, raw := range days.list("days") {
			if totals, ok := raw.(map[string]any)["totals"].(map[string]any); ok {
				sum += totals["downtime_minutes"].(float64)
			}
		}
		return sum
	}
	outages := func() string {
		return w.expect(w.call("GET", "/api/v1/registry/outages", nil, w.supervisor), 200).str("total")
	}

	// Mark pending 90 minutes ago: not down, no incident, no alert, no minutes.
	downAlerts := count("registry.site_down")
	markedAt := ago(90 * time.Minute)
	pend := w.expect(w.call("POST", events, map[string]any{
		"track": "status", "value": "pending_confirmation", "occurred_at": stamp(markedAt), "note": "alarm at the cabinet",
	}, w.reporter), 201)
	pendingID := pend.str("event", "id")
	if pend.str("incident") != "" || pend.str("event", "value") != "pending_confirmation" {
		t.Fatalf("a pending confirmation should open nothing: %s", pend.Raw)
	}
	if outages() != "0" || downMinutes() != 0 || count("registry.site_down") != downAlerts {
		t.Fatalf("a pending confirmation must not count as down: outages %s, minutes %v", outages(), downMinutes())
	}
	// Everyone sees the same state, and the board can point at the entry to confirm.
	for name, token := range map[string]string{"staff": w.supervisor, "customer": w.customer} {
		board := w.expect(w.call("GET", "/api/v1/registry/board", nil, token), 200)
		row := board.list("sites")[0].(map[string]any)
		sum := board.Body["summary"].(map[string]any)
		// Only someone who can record is given the entry to confirm.
		entry, _ := row["confirm_entry_id"].(string)
		wantEntry := ""
		if name == "staff" {
			wantEntry = pendingID
		}
		if row["status"] != "pending_confirmation" || entry != wantEntry ||
			sum["pending_confirmation"] != 1.0 || sum["down"] != 0.0 || sum["up"] != 0.0 {
			t.Fatalf("%s board = %v / %v", name, row, sum)
		}
	}

	// It takes no reason, comes only after UP, and a DOWN cannot be entered around it.
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "pending_confirmation", "reason_code": "rect_tripped"}, w.reporter), 400)
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "pending_confirmation"}, w.reporter), 409)
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "down", "reason_code": "rect_tripped"}, w.reporter), 409)
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "down", "reason_code": "rect_tripped", "occurred_at": stamp(markedAt.Add(-30 * time.Minute))}, w.reporter), 409)

	// Confirming needs the cause and the right to record, and is for the entry itself.
	confirm := "/api/v1/registry/events/" + pendingID + "/confirm"
	w.expect(w.call("POST", confirm, map[string]any{}, w.reporter), 400)
	w.expect(w.call("POST", confirm, map[string]any{"reason_code": "rect_tripped"}, w.customer), 403)
	w.expect(w.call("POST", "/api/v1/registry/events/"+w.site+"/confirm", map[string]any{"reason_code": "rect_tripped"}, w.reporter), 404)

	// Confirmed: DOWN from the moment it was first marked, with the incident and the alert.
	done := w.expect(w.call("POST", confirm, map[string]any{"reason_code": "rect_tripped", "client_key": "k-confirm-1"}, w.reporter), 201)
	incident := done.str("incident", "id")
	if incident == "" || done.str("event", "value") != "down" || done.str("event", "reason", "code") != "rect_tripped" {
		t.Fatalf("confirming should record a DOWN with the cause and open the incident: %s", done.Raw)
	}
	if again := w.expect(w.call("POST", confirm, map[string]any{"reason_code": "rect_tripped", "client_key": "k-confirm-1"}, w.reporter), 200); again.str("event", "id") != done.str("event", "id") {
		t.Fatalf("a retry must return the same entry: %s", again.Raw)
	}
	w.expect(w.call("POST", confirm, map[string]any{"reason_code": "rect_tripped"}, w.reporter), 409) // no longer the current status
	inc := w.expect(w.call("GET", "/api/v1/incidents/"+incident, nil, w.supervisor), 200)
	started, err := time.Parse(time.RFC3339, inc.str("incident", "started_at"))
	if err != nil || !started.Equal(markedAt) {
		t.Fatalf("the incident should start when it was first marked (%s), not at the confirmation: %s", markedAt, inc.Raw)
	}
	if m := downMinutes(); m < 88 || m > 92 {
		t.Fatalf("downtime should run from the first mark (about 90 minutes), got %v", m)
	}
	confirmedAlerts := count("registry.site_down")
	if outages() != "1" || confirmedAlerts <= downAlerts {
		t.Fatalf("one outage and an alert expected: outages %s, alerts %d (was %d)", outages(), confirmedAlerts, downAlerts)
	}
	// The pending entry stays on the record, as history.
	list := w.expect(w.call("GET", "/api/v1/sites/"+w.site+"/registry?from="+yesterday, nil, w.supervisor), 200)
	kept := false
	for _, raw := range list.list("events") {
		if e := raw.(map[string]any); e["id"] == pendingID && e["value"] == "pending_confirmation" && e["state"] == "active" {
			kept = true
		}
	}
	if !kept {
		t.Fatalf("the pending entry should stay on the record: %s", list.Raw)
	}
	// UP restores the incident as usual.
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "up", "occurred_at": stamp(ago(30 * time.Minute))}, w.reporter), 201)
	if st := w.expect(w.call("GET", "/api/v1/incidents/"+incident, nil, w.supervisor), 200).str("incident", "status"); st != "restored" {
		t.Fatalf("UP should restore the incident, got %s", st)
	}
	restoredAlerts := count("registry.site_up")
	if restoredAlerts == 0 {
		t.Fatal("restoring an outage should tell the site's people it is back")
	}

	// A false alarm: pending, then UP. No outage, no minutes, nobody told the site is back.
	before := downMinutes()
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "pending_confirmation", "occurred_at": stamp(ago(20 * time.Minute))}, w.reporter), 201)
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "up", "occurred_at": stamp(ago(5 * time.Minute))}, w.reporter), 201)
	if outages() != "1" || downMinutes() != before || count("registry.site_down") != confirmedAlerts || count("registry.site_up") != restoredAlerts {
		t.Fatalf("a cleared pending confirmation must leave no outage, no minutes and no alert: outages %s, minutes %v (was %v)", outages(), downMinutes(), before)
	}
}
