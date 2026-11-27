package integration

import (
	"strings"
	"testing"
	"time"
)

// The uptime registry's trust rules in one pass: a DOWN opens the incident and
// an UP restores it, the downtime is worked out from the entries, an entry that
// does not change anything is refused, a late entry waits for a supervisor who
// is not its author, the customer sees the component and not the staff detail,
// and a past day nobody approved is never shown to the customer as UP.
func TestRegistry_DownUpIncidentLateEntriesAndWhatTheCustomerSees(t *testing.T) {
	w := newWorkflow(t)
	ago := func(d time.Duration) string { return time.Now().Add(-d).UTC().Format(time.RFC3339) }
	events := "/api/v1/sites/" + w.site + "/registry/events"

	// Mark DOWN three hours ago, generator still running: opens the incident.
	down := w.expect(w.call("POST", events, map[string]any{
		"track": "status", "value": "down", "occurred_at": ago(3 * time.Hour), "reason_code": "rect_tripped",
		"generator_running": true, "client_key": "k-down-1",
	}, w.reporter), 201)
	incident := down.str("incident", "id")
	if incident == "" || down.str("pending") != "false" || down.str("generator_event", "value") != "running" {
		t.Fatalf("a DOWN should open an incident and record the generator: %s", down.Raw)
	}
	// A retry with the same key returns the same entry and opens nothing more.
	again := w.expect(w.call("POST", events, map[string]any{
		"track": "status", "value": "down", "occurred_at": ago(3 * time.Hour), "reason_code": "rect_tripped", "client_key": "k-down-1",
	}, w.reporter), 200)
	if again.str("event", "id") != down.str("event", "id") {
		t.Fatalf("a retry must return the same entry: %s", again.Raw)
	}

	// An entry that changes nothing, a DOWN with no reason, and people who may not record.
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "down", "occurred_at": ago(2 * time.Hour), "reason_code": "rect_tripped"}, w.reporter), 409)
	w.expect(w.call("POST", events, map[string]any{"track": "grid", "value": "off", "occurred_at": ago(2 * time.Hour), "reason_code": "grid_outage"}, w.reporter), 400)
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "up"}, w.customer), 403)
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "up"}, w.ot), 404)

	// Staff see the generator, the reason and the incident; the customer sees the
	// status and the component only.
	staff := w.expect(w.call("GET", "/api/v1/registry/board", nil, w.supervisor), 200)
	row := staff.list("sites")[0].(map[string]any)
	if row["status"] != "down" || row["generator"] != "running" || row["incident"] == nil {
		t.Fatalf("staff board row = %v", row)
	}
	cust := w.expect(w.call("GET", "/api/v1/registry/board", nil, w.customer), 200)
	crow := cust.list("sites")[0].(map[string]any)
	reason, _ := crow["reason"].(map[string]any)
	if crow["status"] != "down" || crow["generator"] != nil || crow["grid"] != nil || reason["component"] != "rectifier" || reason["code"] != nil || reason["note"] != nil {
		t.Fatalf("customer board row leaks or lacks: %v", crow)
	}
	// Every outage is listed for the customer, without owner or severity.
	out := w.expect(w.call("GET", "/api/v1/registry/outages", nil, w.customer), 200)
	if len(out.list("outages")) != 1 || strings.Contains(out.Raw, "owner") || strings.Contains(out.Raw, "severity") {
		t.Fatalf("customer outages = %s", out.Raw)
	}

	// The incident is a normal incident, open and unpublished; the customer cannot open it directly.
	inc := w.expect(w.call("GET", "/api/v1/incidents/"+incident, nil, w.supervisor), 200)
	if inc.str("incident", "status") != "reported" || inc.str("incident", "impact") != "outage" {
		t.Fatalf("incident = %s", inc.Raw)
	}
	w.expect(w.call("GET", "/api/v1/incidents/"+incident, nil, w.customer), 404)

	// Mark UP an hour ago: restoration lands on the incident.
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "up", "occurred_at": ago(time.Hour)}, w.reporter), 201)
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "up", "occurred_at": ago(30 * time.Minute)}, w.reporter), 409)
	inc = w.expect(w.call("GET", "/api/v1/incidents/"+incident, nil, w.supervisor), 200)
	if inc.str("incident", "status") != "restored" {
		t.Fatalf("UP should restore the incident: %s", inc.Raw)
	}

	// Downtime is the two hours between the entries, summed over today and yesterday.
	yesterday := time.Now().In(w.loc).AddDate(0, 0, -1).Format("2006-01-02")
	days := w.expect(w.call("GET", "/api/v1/sites/"+w.site+"/registry?from="+yesterday, nil, w.supervisor), 200)
	total := 0.0
	for _, d := range days.list("days") {
		total += d.(map[string]any)["totals"].(map[string]any)["downtime_minutes"].(float64)
	}
	if total < 119 || total > 121 {
		t.Fatalf("downtime = %v minutes, want about 120: %s", total, days.Raw)
	}
	// A past day nobody approved is never shown to the customer as UP.
	cdays := w.expect(w.call("GET", "/api/v1/sites/"+w.site+"/registry?from="+yesterday+"&to="+yesterday, nil, w.customer), 200)
	d0 := cdays.list("days")[0].(map[string]any)
	if d0["basis"] != "awaiting_approval" || d0["totals"] != nil || len(d0["segments"].([]any)) != 0 {
		t.Fatalf("customer's unapproved day = %v", d0)
	}

	// A late entry (older than the 6 hour window) by someone who cannot approve
	// waits; the person who made it and a reporter cannot approve it; a supervisor can.
	late := w.expect(w.call("POST", events, map[string]any{"track": "grid", "value": "off", "occurred_at": ago(10 * time.Hour)}, w.admin), 201)
	if late.str("pending") != "true" || late.str("event", "state") != "pending_approval" {
		t.Fatalf("late entry should wait: %s", late.Raw)
	}
	lateID := late.str("event", "id")
	w.expect(w.call("POST", "/api/v1/registry/events/"+lateID+"/approve", nil, w.admin), 403)
	w.expect(w.call("POST", "/api/v1/registry/events/"+lateID+"/approve", nil, w.reporter), 403)
	w.expect(w.call("POST", "/api/v1/registry/events/"+lateID+"/approve", nil, w.supervisor), 200)
	w.expect(w.call("POST", "/api/v1/registry/events/"+lateID+"/approve", nil, w.supervisor), 409)

	// A mistaken entry is voided, not edited: the site is down again until re-entered.
	site := w.expect(w.call("GET", "/api/v1/sites/"+w.site+"/registry", nil, w.reporter), 200)
	var upID string
	for _, e := range site.list("events") {
		m := e.(map[string]any)
		if m["track"] == "status" && m["value"] == "up" {
			upID = m["id"].(string)
		}
	}
	w.expect(w.call("POST", "/api/v1/registry/events/"+upID+"/void", map[string]any{"reason": "entered in error"}, w.reporter), 200)
	board := w.expect(w.call("GET", "/api/v1/registry/board", nil, w.supervisor), 200)
	if board.list("sites")[0].(map[string]any)["status"] != "down" {
		t.Fatalf("voiding the UP entry should leave the site down: %s", board.Raw)
	}
}
