package integration

import (
	"testing"
	"time"
)

// "Change power mode" is one request in place of a generator entry and a grid
// entry (DECISIONS 089). It writes the tracks that differ, at one time, through
// the same rules as any entry: a late change waits for a supervisor (one
// approval per entry), a retry returns what it made, a mode the site does not
// have is refused, and the generator's fuel follows the entry it wrote.
func TestRegistryPowerMode_WritesBothTracksTogetherThroughTheNormalRules(t *testing.T) {
	w := newWorkflow(t)
	ago := func(d time.Duration) string { return time.Now().Add(-d).UTC().Format(time.RFC3339) }
	ops := "/api/v1/sites/" + w.site + "/operations"
	power := "/api/v1/sites/" + w.site + "/registry/power-mode"
	started := time.Now().In(w.loc).AddDate(0, 0, -1).Format("2006-01-02")
	boardRow := func(token string) map[string]any {
		return w.expect(w.call("GET", "/api/v1/registry/board", nil, token), 200).list("sites")[0].(map[string]any)
	}
	mode := func(row map[string]any) string {
		m, _ := row["power_mode"].(map[string]any)
		if m == nil {
			return ""
		}
		return m["code"].(string)
	}

	// The site's installed power sources (set when the site is set up) decide
	// what is offered: grid and generator, and solar, which the registry cannot
	// read as a mode and so does not offer.
	w.expect(w.call("PUT", ops, map[string]any{"consumption_lph": 10, "tank_capacity_litres": 1000, "voltage_min": 215, "voltage_max": 235, "registry_started_on": started}, w.admin), 200)
	w.exec(`UPDATE sites SET power_sources = '{grid,generator,solar}' WHERE id = $1`, w.site)
	if src := boardRow(w.supervisor)["power_sources"].([]any); len(src) != 2 || src[0].(map[string]any)["code"] != "grid" || src[1].(map[string]any)["code"] != "generator" {
		t.Fatalf("modes offered = %v", src)
	}
	w.expect(w.call("POST", "/api/v1/sites/"+w.site+"/fuel", map[string]any{"kind": "delivery", "litres": 500, "occurred_at": ago(4 * time.Hour)}, w.reporter), 201)

	// A mode the site does not have, one it is already on, nonsense and a customer.
	w.expect(w.call("POST", power, map[string]any{"mode": "battery"}, w.reporter), 400)
	w.expect(w.call("POST", power, map[string]any{"mode": "solar"}, w.reporter), 400)
	w.expect(w.call("POST", power, map[string]any{"mode": "grid"}, w.reporter), 409) // a new site reads grid
	w.expect(w.call("POST", power, map[string]any{"mode": "generator"}, w.customer), 403)

	// A late change (10 h ago, past the 6 h window) by someone who cannot approve
	// waits: both entries pending, the mode unchanged, each needing a supervisor.
	late := w.expect(w.call("POST", power, map[string]any{"mode": "generator", "occurred_at": ago(10 * time.Hour)}, w.admin), 201)
	entries := late.list("entries")
	if late.str("pending") != "true" || len(entries) != 2 {
		t.Fatalf("a late change should wait, with both entries: %s", late.Raw)
	}
	if mode(boardRow(w.supervisor)) != "grid" {
		t.Fatalf("a change waiting for approval must not change the mode: %v", boardRow(w.supervisor))
	}
	for _, e := range entries {
		id := e.(map[string]any)["id"].(string)
		if e.(map[string]any)["state"] != "pending_approval" {
			t.Fatalf("entry = %v", e)
		}
		w.expect(w.call("POST", "/api/v1/registry/events/"+id+"/approve", nil, w.admin), 403)
		w.expect(w.call("POST", "/api/v1/registry/events/"+id+"/approve", nil, w.supervisor), 200)
	}
	row := boardRow(w.supervisor)
	if mode(row) != "generator" || row["generator"] != "running" || row["grid"] != "off" {
		t.Fatalf("after approval the site is on the generator: %v", row)
	}
	w.expect(w.call("POST", power, map[string]any{"mode": "generator"}, w.reporter), 409)

	// Back to the grid an hour ago: both tracks at the same moment, and a retry
	// with the same key answers with the same entries.
	body := map[string]any{"mode": "grid", "occurred_at": ago(time.Hour), "client_key": "power-1"}
	first := w.expect(w.call("POST", power, body, w.reporter), 201)
	list := first.list("entries")
	if len(list) != 2 || first.str("pending") != "false" || first.str("mode", "code") != "grid" {
		t.Fatalf("grid = %s", first.Raw)
	}
	if list[0].(map[string]any)["occurred_at"] != list[1].(map[string]any)["occurred_at"] {
		t.Fatalf("both entries should carry one time: %s", first.Raw)
	}
	again := w.expect(w.call("POST", power, body, w.reporter), 200)
	if again.str("repeated") != "true" || len(again.list("entries")) != 2 ||
		again.list("entries")[0].(map[string]any)["id"] != list[0].(map[string]any)["id"] {
		t.Fatalf("a retry should return the same entries: %s", again.Raw)
	}

	// The generator ran from the approved late entry to the grid entry; the fuel
	// estimate counts the three hours after the delivery (500 - 30).
	fuel, _ := boardRow(w.supervisor)["fuel"].(map[string]any)
	if fuel == nil || fuel["litres"].(float64) < 469 || fuel["litres"].(float64) > 471 {
		t.Fatalf("fuel after the generator run = %v", fuel)
	}

	// With a battery installed, a change from the grid writes only the track that
	// differs; everyone who sees the generator and grid sees the mode.
	w.exec(`UPDATE sites SET power_sources = '{grid,generator,battery}' WHERE id = $1`, w.site)
	one := w.expect(w.call("POST", power, map[string]any{"mode": "battery"}, w.reporter), 201)
	if len(one.list("entries")) != 1 || one.str("mode", "code") != "battery" {
		t.Fatalf("battery should write only the grid entry: %s", one.Raw)
	}
	crow := boardRow(w.customer)
	if mode(crow) != "battery" || len(crow["power_sources"].([]any)) != 3 {
		t.Fatalf("the customer reads the mode like everyone (DECISIONS 087): %v", crow)
	}
}
