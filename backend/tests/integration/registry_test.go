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
	// The customer sees what staff see (DECISIONS 087): the generator and grid and
	// the fault, but not Coloplus's own note or the people behind an entry.
	if crow["status"] != "down" || crow["generator"] != "running" || crow["grid"] == nil || reason["component"] != "rectifier" || reason["code"] != "rect_tripped" || reason["note"] != nil {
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
		if totals, ok := d.(map[string]any)["totals"].(map[string]any); ok { // a day before the site joined the registry has none
			total += totals["downtime_minutes"].(float64)
		}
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
	// The supervisor's inbox lists it, and only the supervisor's: neither the
	// administrator who made it nor a reporter is offered it.
	// The restoration waiting for someone to confirm it is in the same inbox.
	if all := w.expect(w.call("GET", "/api/v1/approvals", nil, w.supervisor), 200); all.str("total") != "2" {
		t.Fatalf("supervisor inbox = %s", all.Raw)
	}
	inbox := w.expect(w.call("GET", "/api/v1/approvals?kind=registry_entry", nil, w.supervisor), 200)
	if inbox.str("total") != "1" || inbox.list("items")[0].(map[string]any)["kind"] != "registry_entry" || inbox.list("items")[0].(map[string]any)["can_decide"] != true {
		t.Fatalf("supervisor inbox = %s", inbox.Raw)
	}
	for _, tok := range []string{w.admin, w.reporter} {
		if got := w.expect(w.call("GET", "/api/v1/approvals", nil, tok), 200).str("total"); got != "0" {
			t.Fatalf("this person must not be offered the late entry, inbox total = %s", got)
		}
	}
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

// The estimated tank follows the generator's running minutes (not the site's
// status), the low-fuel alert uses the site's own threshold and goes once per
// episode to the people chosen for that site, and each site keeps its own choice.
func TestRegistry_FuelFollowsTheGeneratorAndTheLowAlertGoesToChosenPeople(t *testing.T) {
	w := newWorkflow(t)
	ago := func(d time.Duration) string { return time.Now().Add(-d).UTC().Format(time.RFC3339) }
	events := "/api/v1/sites/" + w.site + "/registry/events"
	ops := "/api/v1/sites/" + w.site + "/operations"
	started := time.Now().In(w.loc).AddDate(0, 0, -1).Format("2006-01-02")

	// The administrator sets the fuel rate, the tank, the threshold and the voltage range.
	w.expect(w.call("PUT", ops, map[string]any{
		"consumption_lph": 10, "tank_capacity_litres": 1000, "fuel_threshold_litres": 450,
		"voltage_min": 215, "voltage_max": 235, "registry_started_on": started,
	}, w.admin), 200)
	w.expect(w.call("PUT", ops, map[string]any{"consumption_lph": 10, "voltage_min": 235, "voltage_max": 215}, w.admin), 400)
	// The NOC Manager runs the sites too (DECISIONS 092); the same values, so nothing below changes.
	w.expect(w.call("PUT", ops, map[string]any{
		"consumption_lph": 10, "tank_capacity_litres": 1000, "fuel_threshold_litres": 450,
		"voltage_min": 215, "voltage_max": 235, "registry_started_on": started,
	}, w.supervisor), 200)
	w.expect(w.call("PUT", ops, map[string]any{"consumption_lph": 10}, w.reporter), 403)
	w.expect(w.call("PUT", ops, map[string]any{"consumption_lph": 10}, w.customer), 403)

	// 500 litres in at -4h. Down from -3h with the generator running, stopped at -2h.
	w.expect(w.call("POST", "/api/v1/sites/"+w.site+"/fuel", map[string]any{"kind": "delivery", "litres": 500, "occurred_at": ago(4 * time.Hour)}, w.reporter), 201)
	w.expect(w.call("POST", events, map[string]any{
		"track": "status", "value": "down", "occurred_at": ago(3 * time.Hour), "reason_code": "rect_tripped", "generator_running": true,
	}, w.reporter), 201)
	w.expect(w.call("POST", events, map[string]any{"track": "generator", "value": "stopped", "occurred_at": ago(2 * time.Hour)}, w.reporter), 201)

	// One hour of running (10 L) while the site was DOWN, then none: 490 L, an estimate.
	board := w.expect(w.call("GET", "/api/v1/registry/board", nil, w.supervisor), 200)
	fuel, _ := board.list("sites")[0].(map[string]any)["fuel"].(map[string]any)
	if fuel == nil || fuel["basis"] != "estimate" || fuel["litres"].(float64) < 489 || fuel["litres"].(float64) > 491 || fuel["low"] != false {
		t.Fatalf("fuel on the board = %v", fuel)
	}
	if crow := w.expect(w.call("GET", "/api/v1/registry/board", nil, w.customer), 200).list("sites")[0].(map[string]any); crow["fuel"] == nil {
		t.Fatalf("the customer sees fuel like everyone (DECISIONS 087): %v", crow)
	}

	// Raise the threshold above the level: low. The default goes to the supervisors and reporters on the site.
	w.expect(w.call("PUT", ops, map[string]any{
		"consumption_lph": 10, "tank_capacity_litres": 1000, "fuel_threshold_litres": 495,
		"voltage_min": 215, "voltage_max": 235, "registry_started_on": started,
	}, w.admin), 200)
	lowMails := func(addr string) int {
		n := 0
		for _, m := range w.mailer.to(addr) {
			if strings.Contains(m.Subject, "Fuel running low") {
				n++
			}
		}
		return n
	}
	alert := func() {
		t.Helper()
		if _, err := w.fuel.AlertLow(t.Context()); err != nil {
			t.Fatal(err)
		}
		w.dispatch()
	}
	alert()
	for _, addr := range []string{w.repEmail, w.supEmail} {
		if got := lowMails(addr); got != 1 {
			t.Fatalf("%s should get one low-fuel email by default, got %d", addr, got)
		}
	}
	if got := lowMails(w.airEmail); got != 0 {
		t.Fatalf("the customer was emailed %d times about low fuel", got)
	}
	alert()
	if got := lowMails(w.repEmail); got != 1 {
		t.Fatalf("the same episode must not be repeated, the reporter has %d emails", got)
	}

	// Choose only the supervisor for this site; a new entry starts a new episode and only they are told.
	me := w.expect(w.call("GET", "/api/v1/auth/me", nil, w.supervisor), 200).str("user", "id")
	rule := w.expect(w.call("PUT", "/api/v1/sites/"+w.site+"/alert-recipients/fuel_low", map[string]any{"mode": "selected", "user_ids": []string{me}}, w.supervisor), 200)
	if len(rule.list("resolved")) != 1 || len(rule.list("candidates")) < 2 {
		t.Fatalf("rule = %s", rule.Raw)
	}
	w.expect(w.call("PUT", "/api/v1/sites/"+w.site+"/alert-recipients/fuel_low", map[string]any{"mode": "selected", "user_ids": []string{w.reporterID}}, w.customer), 403)
	w.expect(w.call("POST", "/api/v1/sites/"+w.site+"/fuel", map[string]any{"kind": "reading", "litres": 480, "occurred_at": ago(time.Minute)}, w.reporter), 201)
	alert()
	if sup, rep := lowMails(w.supEmail), lowMails(w.repEmail); sup != 2 || rep != 1 {
		t.Fatalf("with only the supervisor chosen, the supervisor has %d emails (want 2) and the reporter %d (want 1)", sup, rep)
	}
}

// The simulated voltage stays inside the site's range, is labelled simulated,
// is staff-only, and an hour with downtime has no reading.
func TestRegistry_SimulatedVoltageStaysInRangeAndIsStaffOnly(t *testing.T) {
	w := newWorkflow(t)
	started := time.Now().In(w.loc).AddDate(0, 0, -1).Format("2006-01-02")
	w.expect(w.call("PUT", "/api/v1/sites/"+w.site+"/operations", map[string]any{
		"voltage_min": 215, "voltage_max": 235, "registry_started_on": started,
	}, w.admin), 200)

	// Saving the range already filled in the hours since the site joined the
	// registry, so the hourly run has nothing left to add, and an hour keeps
	// the reading it has.
	var before, after int
	count := func(n *int) {
		if err := w.pool.QueryRow(t.Context(), `SELECT count(*) FROM registry_voltage WHERE site_id = $1`, w.site).Scan(n); err != nil {
			t.Fatal(err)
		}
	}
	count(&before)
	if _, err := w.registry.GenerateVoltage(t.Context()); err != nil {
		t.Fatal(err)
	}
	count(&after)
	if before == 0 || after != before {
		t.Fatalf("the saved range should already have filled the hours: %d readings before the run, %d after", before, after)
	}
	yesterday := time.Now().In(w.loc).AddDate(0, 0, -1).Format("2006-01-02")
	day := w.expect(w.call("GET", "/api/v1/sites/"+w.site+"/registry?from="+yesterday+"&to="+yesterday, nil, w.supervisor), 200).list("days")[0].(map[string]any)
	filled := 0
	for _, h := range day["hours"].([]any) {
		if h.(map[string]any)["volts"] != nil {
			filled++
		}
	}
	if filled < 20 {
		t.Fatalf("yesterday should have a reading for almost every hour, has %d", filled)
	}
	row := w.expect(w.call("GET", "/api/v1/registry/board", nil, w.supervisor), 200).list("sites")[0].(map[string]any)
	v, _ := row["voltage"].(map[string]any)
	if v == nil || v["simulated"] != true || v["volts"].(float64) < 215 || v["volts"].(float64) > 235 {
		t.Fatalf("voltage = %v", row["voltage"])
	}
	if crow := w.expect(w.call("GET", "/api/v1/registry/board", nil, w.customer), 200).list("sites")[0].(map[string]any); crow["voltage"] == nil {
		t.Fatal("the customer sees voltage like everyone (DECISIONS 087)")
	}

	// Down: no supply, so no reading is shown.
	w.expect(w.call("POST", "/api/v1/sites/"+w.site+"/registry/events", map[string]any{"track": "status", "value": "down", "reason_code": "grid_outage"}, w.reporter), 201)
	row = w.expect(w.call("GET", "/api/v1/registry/board", nil, w.supervisor), 200).list("sites")[0].(map[string]any)
	if v, _ := row["voltage"].(map[string]any); v == nil || v["volts"] != nil {
		t.Fatalf("a DOWN site must show no reading: %v", row["voltage"])
	}
}

// The administrator keeps the list of faults: a reason added is offered and files
// its incident under the chosen category; one retired is no longer offered but the
// entries that used it keep their words. Nobody else may change the list.
func TestRegistry_AdministratorKeepsTheReasonsList(t *testing.T) {
	w := newWorkflow(t)
	body := map[string]any{"component": "generator", "subgroup": "Mechanical", "label": "Exhaust fault", "incident_category": "generator_failure"}
	w.expect(w.call("POST", "/api/v1/downtime-reasons", body, w.supervisor), 403)
	created := w.expect(w.call("POST", "/api/v1/downtime-reasons", body, w.admin), 201)
	code := created.str("code")
	if code != "generator_exhaust_fault" {
		t.Fatalf("code = %q", code)
	}
	w.expect(w.call("POST", "/api/v1/downtime-reasons", body, w.admin), 409)

	events := "/api/v1/sites/" + w.site + "/registry/events"
	down := w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "down", "reason_code": code}, w.reporter), 201)
	inc := w.expect(w.call("GET", "/api/v1/incidents/"+down.str("incident", "id"), nil, w.supervisor), 200)
	if inc.str("incident", "category") != "generator_failure" {
		t.Fatalf("incident = %s", inc.Raw)
	}

	w.expect(w.call("PATCH", "/api/v1/downtime-reasons/"+code, map[string]any{"label": "Exhaust fault", "needs_note": false, "active": false}, w.admin), 200)
	if strings.Contains(w.expect(w.call("GET", "/api/v1/downtime-reasons", nil, w.reporter), 200).Raw, code) {
		t.Fatal("a retired reason must no longer be offered")
	}
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "up"}, w.reporter), 201)
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "down", "reason_code": code}, w.reporter), 400)
}

// Regressions from the review of the registry: voiding a DOWN and entering it
// again leaves no incident open for good, and the voided one no longer shows as
// an outage; a long reason label still lets a site be marked down; a hand-typed
// draft for a day the registry now covers cannot take typed periods.
func TestRegistry_VoidAndReEnterLongLabelsAndHandEntryAfterTheStart(t *testing.T) {
	w := newWorkflow(t)
	ago := func(d time.Duration) string { return time.Now().Add(-d).UTC().Format(time.RFC3339) }
	events := "/api/v1/sites/" + w.site + "/registry/events"

	// A draft typed by hand for yesterday, before the registry covered yesterday...
	id := w.draft(1)
	_, at := w.reportDay(1)
	// ...then a supervisor records an entry for yesterday, which starts the registry there.
	w.expect(w.call("POST", events, map[string]any{"track": "grid", "value": "off", "occurred_at": at(10, 0)}, w.supervisor), 201)
	w.expect(w.call("PUT", "/api/v1/daily-reports/"+id, map[string]any{
		"row_version": 1, "notes": "typed", "outage_reason": "grid",
		"intervals": []any{iv(at(0, 0), at(12, 0), "served", "grid"), iv(at(12, 0), at(13, 0), "outage", "")},
	}, w.reporter), 409)

	// DOWN at -3h, UP at -1h. Then the DOWN is voided and entered again with another reason.
	down := w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "down", "occurred_at": ago(3 * time.Hour), "reason_code": "grid_outage"}, w.reporter), 201)
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "up", "occurred_at": ago(time.Hour)}, w.reporter), 201)
	w.expect(w.call("POST", "/api/v1/registry/events/"+down.str("event", "id")+"/void", map[string]any{"reason": "wrong fault chosen"}, w.reporter), 200)
	again := w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "down", "occurred_at": ago(3 * time.Hour), "reason_code": "rect_tripped"}, w.reporter), 201)
	second := again.str("incident", "id")
	if second == "" || second == down.str("incident", "id") {
		t.Fatalf("the re-entered DOWN should open its own incident: %s", again.Raw)
	}
	if st := w.expect(w.call("GET", "/api/v1/incidents/"+second, nil, w.supervisor), 200).str("incident", "status"); st != "restored" {
		t.Fatalf("the UP already on record must restore the re-entered DOWN's incident, status = %s", st)
	}
	out := w.expect(w.call("GET", "/api/v1/registry/outages", nil, w.customer), 200)
	if out.str("total") != "1" || out.list("outages")[0].(map[string]any)["incident_id"] != second {
		t.Fatalf("only the standing outage should be listed: %s", out.Raw)
	}

	// A reason label at the limit and a long site name still give a valid incident title.
	long := strings.TrimSpace(strings.Repeat("Very long fault description ", 5)[:119])
	code := w.expect(w.call("POST", "/api/v1/downtime-reasons", map[string]any{"component": "other", "label": long, "incident_category": "other"}, w.admin), 201).str("code")
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "up"}, w.reporter), 409) // already up
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "down", "reason_code": code}, w.reporter), 201)

}

// Bad input and bad timing never reach the record: a future time, an unknown or
// missing reason, an overlong note, a reason on an UP, a suspended site, and a
// customer trying to void or approve are all refused with plain answers.
func TestRegistry_RefusesBadInputAndTheWrongPeople(t *testing.T) {
	w := newWorkflow(t)
	events := "/api/v1/sites/" + w.site + "/registry/events"
	post := func(body map[string]any, tok string, want int) reply {
		t.Helper()
		return w.expect(w.call("POST", events, body, tok), want)
	}
	soon := time.Now().Add(2 * time.Hour).UTC().Format(time.RFC3339)
	post(map[string]any{"track": "status", "value": "down", "reason_code": "grid_outage", "occurred_at": soon}, w.reporter, 400)
	post(map[string]any{"track": "status", "value": "down", "reason_code": "no_such_fault"}, w.reporter, 400)
	post(map[string]any{"track": "status", "value": "down"}, w.reporter, 400)
	post(map[string]any{"track": "status", "value": "down", "reason_code": "other"}, w.reporter, 400) // "Other" needs a description
	post(map[string]any{"track": "status", "value": "down", "reason_code": "grid_outage", "note": strings.Repeat("x", 1001)}, w.reporter, 400)
	post(map[string]any{"track": "sideways", "value": "down"}, w.reporter, 400)
	post(map[string]any{"track": "status", "value": "maybe"}, w.reporter, 400)
	post(map[string]any{"track": "generator", "value": "running", "reason_code": "grid_outage"}, w.reporter, 400)

	down := post(map[string]any{"track": "status", "value": "down", "reason_code": "grid_outage"}, w.reporter, 201)
	id := down.str("event", "id")
	w.expect(w.call("POST", "/api/v1/registry/events/"+id+"/void", map[string]any{"reason": "entered in error"}, w.customer), 403)
	w.expect(w.call("POST", "/api/v1/registry/events/"+id+"/void", map[string]any{"reason": "x"}, w.reporter), 400) // a reason is required
	w.expect(w.call("POST", "/api/v1/registry/events/"+id+"/approve", nil, w.customer), 403)
	w.expect(w.call("POST", "/api/v1/registry/events/"+id+"/approve", nil, w.supervisor), 409)                               // it is not pending
	w.expect(w.call("POST", "/api/v1/registry/events/"+id+"/void", map[string]any{"reason": "entered in error"}, w.ot), 404) // outside their sites
	w.expect(w.call("POST", "/api/v1/registry/events/"+id+"/void", map[string]any{"reason": "entered in error"}, w.reporter), 200)
	w.expect(w.call("POST", "/api/v1/registry/events/"+id+"/void", map[string]any{"reason": "entered in error"}, w.reporter), 409) // already voided

	// A suspended site takes no entries.
	w.exec(`UPDATE sites SET status = 'suspended' WHERE id = $1`, w.site)
	post(map[string]any{"track": "status", "value": "down", "reason_code": "grid_outage"}, w.reporter, 400)
}
