package integration

import (
	"strings"
	"testing"
	"time"
)

// A past outage (DECISIONS 093) is one DOWN and one UP checked as a pair: a
// forgotten outage goes in before a later one, a late one waits for one
// decision on both halves, it never lands inside another outage, and voiding
// either half voids both. A cleared pending confirmation no longer blocks it,
// and a single DOWN right before a pending confirmation is told what to do.
func TestRegistryPastOutage_PairBeforeALaterOutageDecidedOnce(t *testing.T) {
	w := newWorkflow(t)
	now := time.Now()
	yesterday := now.In(w.loc).AddDate(0, 0, -1).Format("2006-01-02")
	today := now.In(w.loc).Format("2006-01-02")
	w.expect(w.call("PUT", "/api/v1/sites/"+w.site+"/operations", map[string]any{"voltage_min": 215, "voltage_max": 235, "registry_started_on": yesterday}, w.admin), 200)
	events := "/api/v1/sites/" + w.site + "/registry/events"
	past := "/api/v1/sites/" + w.site + "/registry/past-outage"
	ago := func(d time.Duration) string { return now.Add(-d).UTC().Format(time.RFC3339) }
	status := func(value string, d time.Duration) reply {
		body := map[string]any{"track": "status", "value": value, "occurred_at": ago(d)}
		if value == "down" {
			body["reason_code"] = "grid_outage"
		}
		return w.expect(w.call("POST", events, body, w.reporter), 201)
	}

	// A later outage is on record, then a pending confirmation that was cleared.
	status("down", 40*time.Minute)
	status("up", 30*time.Minute)
	status("pending_confirmation", 20*time.Minute)
	status("up", 10*time.Minute)

	// One DOWN on its own, right before that pending confirmation, is refused with
	// a message that says what to do, not that the site is pending now.
	single := w.expect(w.call("POST", events, map[string]any{
		"track": "status", "value": "down", "reason_code": "grid_outage", "occurred_at": ago(25 * time.Minute),
	}, w.reporter), 409)
	if msg := single.str("error"); !strings.Contains(msg, "past outage") {
		t.Fatalf("single DOWN before a pending confirmation: %q", msg)
	}

	// The forgotten outage, 8 to 7 hours ago, goes in as a pair and waits.
	body := map[string]any{"from": ago(8 * time.Hour), "to": ago(7 * time.Hour), "reason_code": "grid_outage", "client_key": uniq("past")}
	made := w.expect(w.call("POST", past, body, w.reporter), 201)
	downID, upID := made.str("down", "id"), made.str("up", "id")
	if made.Body["pending"] != true || made.str("down", "state") != "pending_approval" || made.str("up", "pair_id") != downID {
		t.Fatalf("a late past outage = %s", made.Raw)
	}
	again := w.expect(w.call("POST", past, body, w.reporter), 200) // a retry gives the same entries
	if again.str("down", "id") != downID {
		t.Fatalf("retry made new entries: %s", again.Raw)
	}

	// It cannot overlap an outage on record, nor start while the site is down.
	w.expect(w.call("POST", past, map[string]any{"from": ago(50 * time.Minute), "to": ago(35 * time.Minute), "reason_code": "grid_outage"}, w.reporter), 409)
	w.expect(w.call("POST", past, map[string]any{"from": ago(2 * time.Hour), "to": ago(-time.Hour), "reason_code": "grid_outage"}, w.reporter), 400)

	// One decision: one item in the queue, the operator cannot approve, and the
	// supervisor approving the UP half approves both.
	items := 0
	for _, raw := range w.expect(w.call("GET", "/api/v1/approvals", nil, w.supervisor), 200).list("items") {
		it := raw.(map[string]any)
		if it["id"] == upID {
			t.Fatal("the UP half of a past outage is listed on its own")
		}
		if it["id"] == downID {
			items++
		}
	}
	if items != 1 {
		t.Fatalf("past outage items in Approvals = %d, want 1", items)
	}
	w.expect(w.call("POST", "/api/v1/registry/events/"+downID+"/approve", map[string]any{}, w.reporter), 403)
	w.expect(w.call("POST", "/api/v1/registry/events/"+upID+"/approve", map[string]any{}, w.supervisor), 200)

	summary := func() map[string]any {
		r := w.expect(w.call("GET", "/api/v1/registry/summary?site_id="+w.site+"&from="+yesterday+"&to="+today, nil, w.supervisor), 200)
		return r.Body["totals"].(map[string]any)
	}
	tot := summary()
	if tot["outages"] != 2.0 || tot["restored_outages"] != 2.0 {
		t.Fatalf("after approval: %v", tot)
	}
	if d := tot["downtime_minutes"].(float64); d < 69 || d > 71 {
		t.Fatalf("downtime = %v, want 70 (60 past + 10 later)", d)
	}
	view := w.expect(w.call("GET", "/api/v1/sites/"+w.site+"/registry?from="+yesterday+"&to="+today, nil, w.supervisor), 200)
	var incident string
	for _, raw := range view.list("events") {
		e := raw.(map[string]any)
		if e["id"] == downID {
			if e["state"] != "active" || e["incident_id"] == nil {
				t.Fatalf("approved past DOWN = %v", e)
			}
			incident = e["incident_id"].(string)
		}
	}
	if st := w.expect(w.call("GET", "/api/v1/incidents/"+incident, nil, w.supervisor), 200).str("incident", "status"); st != "restored" {
		t.Fatalf("the past outage's incident is %q, want restored", st)
	}

	// Voiding one half voids both: the record is as it was before.
	w.expect(w.call("POST", "/api/v1/registry/events/"+upID+"/void", map[string]any{"reason": "entered on the wrong site"}, w.supervisor), 200)
	if tot := summary(); tot["outages"] != 1.0 {
		t.Fatalf("after voiding the UP half: %v", tot)
	}

	// Someone who can approve enters it again: it counts at once.
	again2 := w.expect(w.call("POST", past, map[string]any{"from": ago(6*time.Hour + 30*time.Minute), "to": ago(6 * time.Hour), "reason_code": "grid_outage"}, w.supervisor), 201)
	if again2.Body["pending"] != false || again2.str("down", "state") != "active" || again2.str("incident", "id") == "" {
		t.Fatalf("a supervisor's past outage = %s", again2.Raw)
	}
}
