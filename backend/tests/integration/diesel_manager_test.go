package integration

import (
	"testing"
	"time"

	"coloplus-backend/internal/domain"
)

// The Diesel Manager reaches every site without being assigned any and sets
// anything fuel: what went into the tank, the tank's level (a reading), the
// litres per hour, the tank size and the low-diesel threshold. It holds nothing
// else about the site's operating values (DECISIONS 100). Others cannot set them.
func TestDieselManager_AllSitesAndEverythingFuel(t *testing.T) {
	w := newWorkflow(t)
	email, _ := w.seedUser(domain.Role("diesel_manager")) // no site assigned
	dm := w.login(email)
	ops := "/api/v1/sites/" + w.site + "/operations"
	fs := "/api/v1/sites/" + w.site + "/fuel-settings"
	fuel := "/api/v1/sites/" + w.site + "/fuel"
	ago := func(d time.Duration) string { return time.Now().Add(-d).UTC().Format(time.RFC3339) }

	w.expect(w.call("PUT", ops, map[string]any{
		"consumption_lph": 10, "tank_capacity_litres": 1000, "fuel_threshold_litres": 450, "voltage_min": 215, "voltage_max": 235,
	}, w.admin), 200)

	// Sees the site though none is assigned.
	w.expect(w.call("GET", "/api/v1/sites/"+w.site, nil, dm), 200)

	// Sets all three fuel settings; the voltage range stays as it was.
	w.expect(w.call("PUT", fs, map[string]any{"consumption_lph": 12.5, "tank_capacity_litres": 2000, "fuel_threshold_litres": 300}, dm), 200)
	got := w.expect(w.call("GET", fs, nil, dm), 200)
	if got.Body["consumption_lph"] != 12.5 || got.Body["tank_capacity_litres"] != float64(2000) || got.Body["fuel_threshold_litres"] != float64(300) {
		t.Fatalf("fuel settings = %s", got.Raw)
	}
	kept := w.expect(w.call("GET", ops, nil, w.admin), 200)
	if kept.Body["fuel_threshold_litres"] != float64(300) || kept.Body["consumption_lph"] != 12.5 || kept.Body["voltage_min"] != float64(215) || kept.Body["voltage_max"] != float64(235) {
		t.Fatalf("operating values after the fuel change = %s", kept.Raw)
	}
	w.expect(w.call("PUT", fs, map[string]any{"consumption_lph": 12.5, "tank_capacity_litres": 2000, "fuel_threshold_litres": 5000}, dm), 400) // threshold above the tank
	w.expect(w.call("PUT", fs, map[string]any{"consumption_lph": 0, "tank_capacity_litres": 2000}, dm), 400)

	// Sets what is in the tank: a delivery, then a tank reading, which is the level.
	w.expect(w.call("POST", fuel, map[string]any{"kind": "delivery", "litres": 300, "occurred_at": ago(2 * time.Hour)}, dm), 201)
	w.expect(w.call("POST", fuel, map[string]any{"kind": "reading", "litres": 1500, "occurred_at": ago(time.Hour)}, dm), 201)
	st := w.expect(w.call("GET", fuel, nil, dm), 200)
	if lit, _ := st.Body["estimate"].(map[string]any)["litres"].(float64); lit < 1480 || lit > 1500 {
		t.Fatalf("level after a tank reading of 1500 = %s", st.Raw)
	}

	// Nothing more: not the voltage range, not a registry entry; and nobody
	// without the permission sets the fuel settings.
	w.expect(w.call("PUT", ops, map[string]any{"consumption_lph": 10}, dm), 403)
	w.expect(w.call("POST", "/api/v1/sites/"+w.site+"/registry/events", map[string]any{
		"track": "status", "value": "down", "occurred_at": time.Now().Add(-time.Minute).UTC().Format(time.RFC3339), "reason_code": "rect_tripped",
	}, dm), 403)
	w.expect(w.call("PUT", fs, map[string]any{"fuel_threshold_litres": 100}, w.reporter), 403)
	w.expect(w.call("PUT", fs, map[string]any{"fuel_threshold_litres": 100}, w.customer), 403)
}
