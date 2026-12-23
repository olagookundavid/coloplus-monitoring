package integration

import (
	"strings"
	"testing"
	"time"
)

// Check-ins (DECISIONS 106): a person attests the site was up from where it was last
// tracked until now, with any downtime inside the span entered beside it. The span
// chains from the last check-in, cannot be tracked twice, must hold its downtime
// and a DOWN at its end is refused; the downtime is all-or-nothing with the
// check-in. Verified time and compliance are Coloplus's own: a customer is
// refused them and never sent the fields.
func TestRegistryCheckin_ChainsSpansCarriesDowntimeAndStaysInternal(t *testing.T) {
	w := newWorkflow(t)
	now := time.Now()
	yesterday := now.In(w.loc).AddDate(0, 0, -1).Format("2006-01-02")
	w.expect(w.call("PUT", "/api/v1/sites/"+w.site+"/operations", map[string]any{"registry_started_on": yesterday}, w.admin), 200)
	base := "/api/v1/sites/" + w.site + "/registry"
	ago := func(d time.Duration) string { return now.Add(-d).UTC().Format(time.RFC3339) }

	// The customer can neither check a site in nor read what was attested.
	w.expect(w.call("POST", base+"/check-in", map[string]any{}, w.customer), 403)
	w.expect(w.call("GET", base+"/check-ins", nil, w.customer), 403)
	w.expect(w.call("GET", "/api/v1/registry/compliance", nil, w.customer), 403)

	// The first check-in is for a time three hours ago: it starts at the beginning
	// of that local day and, entered after the fact, is not live. A retry is the same one.
	key := uniq("ci")
	first := w.expect(w.call("POST", base+"/check-in", map[string]any{"to": ago(3 * time.Hour), "client_key": key}, w.reporter), 201)
	firstID, firstTo := first.str("checkin", "id"), first.str("checkin", "covers_to")
	if first.Body["checkin"].(map[string]any)["live"] != false || first.Body["checkin"].(map[string]any)["clamped"] != false {
		t.Fatalf("first check-in = %s", first.Raw)
	}
	if again := w.expect(w.call("POST", base+"/check-in", map[string]any{"to": ago(3 * time.Hour), "client_key": key}, w.reporter), 200); again.str("checkin", "id") != firstID {
		t.Fatalf("a retry made a new check-in: %s", again.Raw)
	}

	// That time is already tracked, so it cannot be tracked again, nor can anything earlier.
	w.expect(w.call("POST", base+"/check-in", map[string]any{"to": ago(4 * time.Hour)}, w.reporter), 409)

	// A downtime window that falls before the span is refused and nothing is recorded:
	// the check-in is not made either.
	outside := map[string]any{"from": ago(5 * time.Hour), "to": ago(4*time.Hour + 30*time.Minute), "reason_code": "grid_outage"}
	w.expect(w.call("POST", base+"/check-in", map[string]any{"outages": []any{outside}}, w.reporter), 400)

	// All or nothing: the first window is good and is written, the second is
	// refused, and the first goes with it. No outage, no incident, no check-in.
	good := map[string]any{"from": ago(2 * time.Hour), "to": ago(90 * time.Minute), "reason_code": "grid_outage"}
	w.expect(w.call("POST", base+"/check-in", map[string]any{"outages": []any{good, outside}}, w.reporter), 400)
	total := func(path string) float64 {
		r := w.expect(w.call("GET", path, nil, w.supervisor), 200)
		n, ok := r.Body["total"].(float64)
		if !ok {
			t.Fatalf("%s has no total: %s", path, r.Raw)
		}
		return n
	}
	if n := total("/api/v1/registry/outages?site_id=" + w.site); n != 0 {
		t.Fatalf("a refused check-in left %v outages behind", n)
	}
	if n := total("/api/v1/incidents?site_id=" + w.site); n != 0 {
		t.Fatalf("a refused check-in left %v incidents behind", n)
	}

	// The owner's case: still up, but it was down for half an hour inside the span.
	window := map[string]any{"from": ago(2 * time.Hour), "to": ago(90 * time.Minute), "reason_code": "grid_outage"}
	second := w.expect(w.call("POST", base+"/check-in", map[string]any{"outages": []any{window}}, w.reporter), 201)
	if second.str("checkin", "covers_from") != firstTo {
		t.Fatalf("the second span starts %s, want where the first ended %s", second.str("checkin", "covers_from"), firstTo)
	}
	outages := second.list("outages")
	if len(outages) != 1 {
		t.Fatalf("outages = %s", second.Raw)
	}
	inc := outages[0].(map[string]any)["incident"]
	if inc == nil {
		t.Fatalf("the downtime inside the check-in opened no incident: %s", second.Raw)
	}
	secondID := second.str("checkin", "id")

	// The downtime is on the record as an outage like any other.
	listed := w.expect(w.call("GET", "/api/v1/registry/outages?site_id="+w.site, nil, w.supervisor), 200)
	if n, _ := listed.Body["total"].(float64); n != 1 {
		t.Fatalf("outages listed = %s", listed.Raw)
	}

	// A site that is DOWN at the end of the span cannot be tracked as up.
	w.expect(w.call("POST", base+"/events", map[string]any{"track": "status", "value": "down", "reason_code": "grid_outage", "occurred_at": ago(2 * time.Minute)}, w.reporter), 201)
	w.expect(w.call("POST", base+"/check-in", map[string]any{}, w.reporter), 409)

	// Staff read where the site is tracked to and the check-ins; verified and
	// unverified minutes ride on each day.
	list := w.expect(w.call("GET", base+"/check-ins", nil, w.supervisor), 200)
	if len(list.list("checkins")) != 2 || list.Body["tracked_until"] == nil || list.Body["due_at"] == nil || list.Body["gap_minutes"].(float64) != 240 {
		t.Fatalf("check-ins = %s", list.Raw)
	}
	days := w.expect(w.call("GET", base, nil, w.supervisor), 200).list("days")
	today := days[0].(map[string]any)
	if today["verified_minutes"] == nil || today["unverified_minutes"] == nil {
		t.Fatalf("a staff day lacks verified minutes: %v", today)
	}

	// The customer is sent none of it: not on the board, not on a day.
	board := w.expect(w.call("GET", "/api/v1/registry/board", nil, w.customer), 200).Raw
	custDays := w.expect(w.call("GET", base, nil, w.customer), 200).Raw
	for _, key := range []string{"tracked_until", "checkin_due_at", "verified_minutes", "unverified_minutes"} {
		if strings.Contains(board, `"`+key+`"`) || strings.Contains(custDays, `"`+key+`"`) {
			t.Fatalf("a customer response carries %q", key)
		}
	}
	staffBoard := w.expect(w.call("GET", "/api/v1/registry/board", nil, w.supervisor), 200).Raw
	if !strings.Contains(staffBoard, `"tracked_until"`) || !strings.Contains(staffBoard, `"checkin_due_at"`) {
		t.Fatalf("the staff board does not say where each site is tracked to: %s", staffBoard)
	}

	// Compliance needs its own permission: an operator is refused, a supervisor is not,
	// and the figures add up from minutes and slots.
	w.expect(w.call("GET", "/api/v1/registry/compliance", nil, w.reporter), 403)
	comp := w.expect(w.call("GET", "/api/v1/registry/compliance?site_id="+w.site, nil, w.supervisor), 200)
	rows := comp.list("sites")
	if len(rows) != 1 {
		t.Fatalf("compliance = %s", comp.Raw)
	}
	tot := rows[0].(map[string]any)["totals"].(map[string]any)
	if tot["verified_minutes"].(float64) <= 0 || tot["eligible_minutes"].(float64) < tot["verified_minutes"].(float64) ||
		tot["expected_updates"].(float64) != tot["actual_updates"].(float64)+tot["late_updates"].(float64)+tot["missed_updates"].(float64) {
		t.Fatalf("compliance totals = %v", tot)
	}

	// A mistaken check-in is voided with a reason, by its author or a supervisor, once.
	w.expect(w.call("POST", "/api/v1/registry/check-ins/"+secondID+"/void", map[string]any{}, w.reporter), 400)
	w.expect(w.call("POST", "/api/v1/registry/check-ins/"+secondID+"/void", map[string]any{"reason": "wrong time"}, w.customer), 403)
	v := w.expect(w.call("POST", "/api/v1/registry/check-ins/"+secondID+"/void", map[string]any{"reason": "wrong time"}, w.reporter), 200)
	if v.str("state") != "voided" {
		t.Fatalf("void = %s", v.Raw)
	}
	w.expect(w.call("POST", "/api/v1/registry/check-ins/"+secondID+"/void", map[string]any{"reason": "again"}, w.supervisor), 409)
	w.expect(w.call("POST", "/api/v1/registry/check-ins/"+firstID+"/void", map[string]any{"reason": "supervisor says so"}, w.supervisor), 200)
}

// A check-in starts a site's registry only inside the backdating window: an old
// first check-in by someone who is not a supervisor must not make the days
// before it read UP with no second person (DECISIONS 106).
func TestRegistryCheckin_StartsTheRegistryOnlyInsideTheBackdatingWindow(t *testing.T) {
	w := newWorkflow(t)
	now := time.Now()
	base := "/api/v1/sites/" + w.site
	started := func() any {
		return w.expect(w.call("GET", base+"/operations", nil, w.supervisor), 200).Body["registry_started_on"]
	}

	w.expect(w.call("POST", base+"/registry/check-in", map[string]any{"to": now.Add(-30 * time.Hour).UTC().Format(time.RFC3339)}, w.reporter), 201)
	if got := started(); got != nil {
		t.Fatalf("a check-in 30 hours old started the registry on %v", got)
	}

	// One that reaches into the window starts it, but no earlier than the window.
	w.expect(w.call("POST", base+"/registry/check-in", map[string]any{}, w.reporter), 201)
	want := now.Add(-6 * time.Hour).In(w.loc).Format("2006-01-02")
	if got := started(); got != want {
		t.Fatalf("registry started on %v, want %s", got, want)
	}
}
