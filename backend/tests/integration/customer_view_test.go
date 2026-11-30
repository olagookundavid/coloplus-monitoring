package integration

import (
	"strings"
	"testing"
	"time"
)

// Up is up and down is down (DECISIONS 085): whatever a customer is sent, on any
// registry or dashboard surface, carries no assumed or unconfirmed figure and
// none of those words, nor the fault behind an outage; Coloplus staff keep the
// internal fields.
func TestCustomerView_NoAssumedFiguresOrFaultsReachACustomer(t *testing.T) {
	w := newWorkflow(t)
	twoDaysAgo := time.Now().In(w.loc).AddDate(0, 0, -2).Format("2006-01-02")
	yesterday := time.Now().In(w.loc).AddDate(0, 0, -1).Format("2006-01-02")
	w.expect(w.call("PUT", "/api/v1/sites/"+w.site+"/operations", map[string]any{"registry_started_on": twoDaysAgo}, w.supervisor), 200)
	w.expect(w.call("POST", "/api/v1/sites/"+w.site+"/registry/events", map[string]any{
		"track": "status", "value": "down", "reason_code": "gen_no_start",
	}, w.reporter), 201)

	paths := []string{
		"/api/v1/registry/board",
		"/api/v1/sites/" + w.site + "/registry?from=" + twoDaysAgo + "&to=" + yesterday,
		"/api/v1/registry/summary?from=" + twoDaysAgo + "&to=" + yesterday,
		"/api/v1/registry/outages",
		"/api/v1/dashboard/overview?date=" + yesterday,
		"/api/v1/dashboard/trend?from=" + twoDaysAgo + "&to=" + yesterday,
	}
	for _, p := range paths {
		raw := w.expect(w.call("GET", p, nil, w.customer), 200).Raw
		lower := strings.ToLower(raw)
		for _, word := range []string{"assum", "unconfirmed", "status_basis", "days_without_report", "data_quality", "awaiting_update"} {
			if strings.Contains(lower, word) {
				t.Fatalf("%s sends a customer %q:\n%s", p, word, raw)
			}
		}
	}

	// The fault behind an outage is Coloplus-only: the customer gets the
	// component, and cannot read the list of faults either.
	if raw := w.expect(w.call("GET", "/api/v1/registry/outages", nil, w.customer), 200).Raw; strings.Contains(raw, `"category"`) || strings.Contains(raw, "generator_failure") {
		t.Fatalf("the outage list tells a customer the fault:\n%s", raw)
	}
	if raw := w.expect(w.call("GET", "/api/v1/registry/outages", nil, w.supervisor), 200).Raw; !strings.Contains(raw, `"category"`) {
		t.Fatalf("staff lose the outage category:\n%s", raw)
	}
	w.expect(w.call("GET", "/api/v1/downtime-reasons", nil, w.customer), 403)

	// Staff keep the internal fields.
	if raw := w.expect(w.call("GET", "/api/v1/registry/board", nil, w.supervisor), 200).Raw; !strings.Contains(raw, "status_basis") {
		t.Fatalf("staff lose the status basis:\n%s", raw)
	}
}
