package integration

import (
	"testing"
	"time"
)

// The API accepts only what an endpoint declares: a field it does not know is
// refused instead of ignored (so a request cannot smuggle in "role" or
// "approved_by"), and a control character such as a NUL byte is refused in any
// text. Ordinary free text, with line breaks and tabs, still goes through.
func TestInputGuard_RefusesWhatTheEndpointDoesNotDeclare(t *testing.T) {
	w := newWorkflow(t)
	w.exec(`UPDATE sites SET consumption_lph = 1, tank_capacity_litres = 2000 WHERE id = $1`, w.site)
	fuelURL := "/api/v1/sites/" + w.site + "/fuel"
	entry := func(extra map[string]any) map[string]any {
		body := map[string]any{"kind": "delivery", "litres": 10, "occurred_at": ago(time.Hour)}
		for k, v := range extra {
			body[k] = v
		}
		return body
	}

	w.expect(w.call("POST", fuelURL, entry(map[string]any{"approved": true}), w.reporter), 400)
	w.expect(w.call("POST", fuelURL, entry(map[string]any{"note": "a\x00b"}), w.reporter), 400)
	w.expect(w.call("POST", fuelURL, entry(map[string]any{"note": "bell\x07"}), w.reporter), 400)
	w.expect(w.call("POST", fuelURL, entry(map[string]any{"note": "driver Ade\nsecond line\tindented"}), w.reporter), 201)

	// A field the endpoint does not declare is refused on a privileged call too.
	w.expect(w.call("PATCH", "/api/v1/users/"+w.reporterID, map[string]any{"is_admin": true}, w.admin), 400)
}
