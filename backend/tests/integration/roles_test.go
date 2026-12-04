package integration

import (
	"strings"
	"testing"
	"time"

	"coloplus-backend/internal/domain"
)

// The administrator decides what each role may do, and it takes effect on the
// next request. What stays fixed is fixed: the administrator keeps what runs the
// system, the customer-view marker and roles.manage cannot move, an unknown
// permission is refused, and nobody approves their own work whatever they hold.
func TestRoles_AdministratorEditsWhatARoleMayDo(t *testing.T) {
	w := newWorkflow(t)
	roleOf := func(r reply, id string) map[string]any {
		for _, raw := range r.list("roles") {
			if m := raw.(map[string]any); m["id"] == id {
				return m
			}
		}
		t.Fatalf("no role %s in %s", id, r.Raw)
		return nil
	}
	// Put every role back as it was, so the other tests see the shipped set.
	original := map[string][]any{}
	for _, id := range []string{"supervisor", "reporter", "customer"} {
		list := w.expect(w.call("GET", "/api/v1/roles", nil, w.admin), 200)
		original[id] = roleOf(list, id)["permissions"].([]any)
	}
	t.Cleanup(func() {
		for id, perms := range original {
			w.call("PUT", "/api/v1/roles/"+id+"/permissions", map[string]any{"permissions": perms}, w.admin)
		}
	})

	// Only the administrator reads or edits roles.
	w.expect(w.call("GET", "/api/v1/roles", nil, w.supervisor), 403)
	w.expect(w.call("PUT", "/api/v1/roles/supervisor/permissions", map[string]any{"permissions": []string{"sites.read"}}, w.supervisor), 403)
	list := w.expect(w.call("GET", "/api/v1/roles", nil, w.admin), 200)
	if len(list.list("permissions")) < 30 || roleOf(list, "customer")["user_count"] == nil {
		t.Fatalf("roles = %s", list.Raw)
	}
	var locked []string
	for _, raw := range list.list("permissions") {
		if m := raw.(map[string]any); m["locked"] == true {
			locked = append(locked, m["id"].(string))
		}
	}
	if len(locked) != 2 {
		t.Fatalf("locked permissions = %v, want published.read and roles.manage", locked)
	}

	// The fixed points.
	sup := roleOf(list, "supervisor")["permissions"].([]any)
	asList := func(extra ...string) []string {
		out := []string{}
		for _, v := range sup {
			out = append(out, v.(string))
		}
		return append(out, extra...)
	}
	put := func(role string, perms []string, want int) reply {
		return w.expect(w.call("PUT", "/api/v1/roles/"+role+"/permissions", map[string]any{"permissions": perms}, w.admin), want)
	}
	put("supervisor", asList("not.a.permission"), 400)
	put("supervisor", asList("published.read"), 400)
	put("supervisor", asList("roles.manage"), 400)
	put("nobody", []string{"sites.read"}, 404)
	put("admin", []string{"sites.read", "sites.all", "roles.manage"}, 400) // loses users.manage
	w.expect(w.call("PUT", "/api/v1/roles/admin/mfa", map[string]any{"required": false}, w.admin), 400)

	// Effect is immediate: a supervisor cannot create a site, is given
	// sites.manage, can, and loses it again.
	site := map[string]any{
		"customer_site_code": uniq("DYN"), "coloplus_code": uniq("CP"), "name": "Dynamic role site", "state": "Lagos",
		"power_sources": []string{"grid"}, "status": "pending_acceptance",
	}
	w.expect(w.call("POST", "/api/v1/sites", site, w.supervisor), 403)
	put("supervisor", asList("sites.manage"), 200)
	site["customer_site_code"], site["coloplus_code"] = uniq("DYN"), uniq("CP")
	made := w.expect(w.call("POST", "/api/v1/sites", site, w.supervisor), 201)
	w.expect(w.call("GET", "/api/v1/sites/"+made.str("id"), nil, w.supervisor), 200) // the creator can open what they made
	put("supervisor", asList(), 200)
	site["customer_site_code"], site["coloplus_code"] = uniq("DYN"), uniq("CP")
	w.expect(w.call("POST", "/api/v1/sites", site, w.supervisor), 403)

	// A change is in the audit log, with what was added.
	audit := w.expect(w.call("GET", "/api/v1/audit?action=role.permissions_changed", nil, w.admin), 200)
	if len(audit.list("events")) < 2 {
		t.Fatalf("role changes are not audited: %s", audit.Raw)
	}

	// Approving needs a second person whatever a role holds: a field service
	// engineer given the right to approve maintenance still cannot approve a
	// window they asked for.
	fseEmail, _ := w.seedUser(domain.Role("field_service_engineer"), w.site)
	fse := w.login(fseEmail)
	rep := w.expect(w.call("GET", "/api/v1/roles", nil, w.admin), 200)
	fsePerms := []string{}
	for _, v := range roleOf(rep, "field_service_engineer")["permissions"].([]any) {
		fsePerms = append(fsePerms, v.(string))
	}
	put("field_service_engineer", append(fsePerms, "maintenance.approve"), 200)
	t.Cleanup(func() { put("field_service_engineer", fsePerms, 200) })
	start := time.Now().In(w.loc).AddDate(0, 0, 9)
	start = time.Date(start.Year(), start.Month(), start.Day(), 8, 0, 0, 0, w.loc)
	asked := w.expect(w.call("POST", "/api/v1/sites/"+w.site+"/maintenance", map[string]any{
		"starts_at": start.Format(time.RFC3339), "ends_at": start.Add(2 * time.Hour).Format(time.RFC3339), "reason": "Roles test",
	}, fse), 201)
	w.expect(w.call("POST", "/api/v1/maintenance/"+asked.str("id")+"/approve", nil, fse), 403)
}

// An alert can be sent to anyone who can see the site, the customer's people
// included, or to whole roles; a customer is sent the reason but never Coloplus's
// own note.
func TestAlerts_AdministratorChoosesWhoIsToldIncludingTheCustomer(t *testing.T) {
	w := newWorkflow(t)
	url := "/api/v1/sites/" + w.site + "/alert-recipients/site_down"
	cfg := w.expect(w.call("GET", url, nil, w.admin), 200)
	hasCustomer := false
	for _, raw := range cfg.list("candidates") {
		if raw.(map[string]any)["role"] == "customer" {
			hasCustomer = true
		}
	}
	if !hasCustomer || len(cfg.list("role_choices")) < 4 {
		t.Fatalf("the customer should be a candidate, and roles choosable: %s", cfg.Raw)
	}
	w.expect(w.call("PUT", url, map[string]any{"mode": "roles", "role_ids": []string{}}, w.admin), 400)
	w.expect(w.call("PUT", url, map[string]any{"mode": "roles", "role_ids": []string{"nobody"}}, w.admin), 400)
	set := w.expect(w.call("PUT", url, map[string]any{"mode": "roles", "role_ids": []string{"customer"}}, w.admin), 200)
	if len(set.list("resolved")) < 1 || set.list("resolved")[0].(map[string]any)["role"] != "customer" {
		t.Fatalf("a roles rule should resolve to the customer's people: %s", set.Raw)
	}
	w.exec(`DELETE FROM notifications WHERE kind = 'registry.site_down'`)
	w.expect(w.call("POST", "/api/v1/sites/"+w.site+"/registry/events", map[string]any{
		"track": "status", "value": "down", "reason_code": "rect_tripped", "note": "Coloplus-only internal note",
	}, w.reporter), 201)
	var body string
	if err := w.pool.QueryRow(t.Context(), `SELECT body FROM notifications WHERE kind = 'registry.site_down' AND recipient = $1`, w.airEmail).Scan(&body); err != nil {
		t.Fatalf("the customer was not told: %v", err)
	}
	if want := "Rectifier tripped"; !strings.Contains(body, want) || strings.Contains(body, "Coloplus-only internal note") {
		t.Fatalf("the customer's email should give the reason and not the note:\n%s", body)
	}
}
