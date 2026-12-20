package integration

import (
	"testing"
	"time"

	"coloplus-backend/internal/domain"
)

// The Diesel Manager reaches every site without being assigned any, records
// diesel and sets the low-diesel threshold, and holds nothing else about the
// site's operating values (DECISIONS 100). Others cannot set the threshold.
func TestDieselManager_AllSitesDieselAndThresholdOnly(t *testing.T) {
	w := newWorkflow(t)
	email, _ := w.seedUser(domain.Role("diesel_manager")) // no site assigned
	dm := w.login(email)
	ops := "/api/v1/sites/" + w.site + "/operations"
	thr := "/api/v1/sites/" + w.site + "/fuel-threshold"

	w.expect(w.call("PUT", ops, map[string]any{
		"consumption_lph": 10, "tank_capacity_litres": 1000, "fuel_threshold_litres": 450, "voltage_min": 215, "voltage_max": 235,
	}, w.admin), 200)

	// Sees the site though none is assigned, and records what was put in the tank.
	w.expect(w.call("GET", "/api/v1/sites/"+w.site, nil, dm), 200)
	w.expect(w.call("POST", "/api/v1/sites/"+w.site+"/fuel", map[string]any{
		"kind": "delivery", "litres": 300, "occurred_at": time.Now().Add(-time.Hour).UTC().Format(time.RFC3339),
	}, dm), 201)

	// Sets the threshold alone; the other operating values stay as they were.
	w.expect(w.call("PUT", thr, map[string]any{"fuel_threshold_litres": 200}, dm), 200)
	if got := w.expect(w.call("GET", thr, nil, dm), 200); got.Body["fuel_threshold_litres"] != float64(200) {
		t.Fatalf("threshold = %s", got.Raw)
	}
	kept := w.expect(w.call("GET", ops, nil, w.admin), 200)
	if kept.Body["fuel_threshold_litres"] != float64(200) || kept.Body["voltage_min"] != float64(215) || kept.Body["consumption_lph"] != float64(10) {
		t.Fatalf("operating values after the threshold change = %s", kept.Raw)
	}
	w.expect(w.call("PUT", thr, map[string]any{"fuel_threshold_litres": 5000}, dm), 400) // more than the tank

	// Nothing more: not the operating values, not a registry entry; and nobody
	// without the permission sets the threshold.
	w.expect(w.call("PUT", ops, map[string]any{"consumption_lph": 10}, dm), 403)
	w.expect(w.call("POST", "/api/v1/sites/"+w.site+"/registry/events", map[string]any{
		"track": "status", "value": "down", "occurred_at": time.Now().Add(-time.Minute).UTC().Format(time.RFC3339), "reason_code": "rect_tripped",
	}, dm), 403)
	w.expect(w.call("PUT", thr, map[string]any{"fuel_threshold_litres": 100}, w.reporter), 403)
	w.expect(w.call("PUT", thr, map[string]any{"fuel_threshold_litres": 100}, w.customer), 403)
}
