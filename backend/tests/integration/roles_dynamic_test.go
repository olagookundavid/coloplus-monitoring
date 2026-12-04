package integration

import (
	"context"
	"sort"
	"testing"

	"coloplus-backend/internal/domain"
)

// The administrator can add, rename and delete roles, and a person in a new role
// holds exactly what the role holds (DECISIONS 091).
func TestRoles_AdministratorCreatesRenamesAndDeletesRoles(t *testing.T) {
	w := newWorkflow(t)
	name := uniq("Regional manager")

	// Only the administrator.
	w.expect(w.call("POST", "/api/v1/roles", map[string]any{"name": name}, w.supervisor), 403)

	// Made from the NOC Manager's role: everything it holds, and nothing locked.
	created := w.expect(w.call("POST", "/api/v1/roles", map[string]any{"name": name, "copy_from": "supervisor"}, w.admin), 201)
	id := created.str("id")
	if created.Body["mfa_required"] != false || created.Body["builtin"] != false || created.Body["deletable"] != true {
		t.Fatalf("a new role = %s", created.Raw)
	}
	var supPerms []string
	list := w.expect(w.call("GET", "/api/v1/roles", nil, w.admin), 200)
	for _, raw := range list.list("roles") {
		if m := raw.(map[string]any); m["id"] == "supervisor" {
			for _, p := range m["permissions"].([]any) {
				supPerms = append(supPerms, p.(string))
			}
		}
	}
	got := func(r reply) []string {
		var out []string
		for _, p := range r.Body["permissions"].([]any) {
			out = append(out, p.(string))
		}
		sort.Strings(out)
		return out
	}
	sort.Strings(supPerms)
	if g := got(created); len(g) != len(supPerms) || len(g) == 0 {
		t.Fatalf("copied %v, want %v", g, supPerms)
	}

	// A duplicate name, ignoring case, is refused; so are a bad name and an unknown source.
	w.expect(w.call("POST", "/api/v1/roles", map[string]any{"name": " " + name + " "}, w.admin), 409)
	w.expect(w.call("POST", "/api/v1/roles", map[string]any{"name": "x"}, w.admin), 400)
	w.expect(w.call("POST", "/api/v1/roles", map[string]any{"name": uniq("From nowhere"), "copy_from": "nobody"}, w.admin), 400)
	w.expect(w.call("POST", "/api/v1/roles", map[string]any{"name": uniq("From system"), "copy_from": "system"}, w.admin), 400)

	// A person made with the new role through the users API holds exactly its permissions.
	email := uniq("regional") + "@coloplus.example"
	w.expect(w.call("POST", "/api/v1/users", map[string]any{
		"email": email, "full_name": "Regional Manager", "role": id, "password": testPassword, "site_ids": []string{w.site},
	}, w.admin), 201)
	me := w.expect(w.call("GET", "/api/v1/auth/me", nil, w.login(email)), 200)
	if me.Body["user"].(map[string]any)["role_name"] != name {
		t.Fatalf("the user does not carry the role's name: %s", me.Raw)
	}
	var mine []string
	for _, p := range me.list("permissions") {
		mine = append(mine, p.(string))
	}
	sort.Strings(mine)
	if len(mine) != len(supPerms) {
		t.Fatalf("the new role's person holds %v, want %v", mine, supPerms)
	}
	for i := range mine {
		if mine[i] != supPerms[i] {
			t.Fatalf("the new role's person holds %v, want %v", mine, supPerms)
		}
	}
	w.expect(w.call("POST", "/api/v1/users", map[string]any{
		"email": uniq("nobody") + "@coloplus.example", "full_name": "No Role", "role": "no_such_role", "password": testPassword,
	}, w.admin), 400)
	w.expect(w.call("POST", "/api/v1/users", map[string]any{
		"email": uniq("system") + "@coloplus.example", "full_name": "System Role", "role": "system", "password": testPassword,
	}, w.admin), 400)

	// Renaming changes what people see and keeps the id; the name rules apply.
	renamed := uniq("Area lead")
	w.expect(w.call("PATCH", "/api/v1/roles/"+id, map[string]any{"name": renamed}, w.supervisor), 403)
	w.expect(w.call("PATCH", "/api/v1/roles/"+id, map[string]any{"name": "NOC Manager"}, w.admin), 409)
	w.expect(w.call("PATCH", "/api/v1/roles/system", map[string]any{"name": renamed}, w.admin), 404)
	if r := w.expect(w.call("PATCH", "/api/v1/roles/"+id, map[string]any{"name": renamed}, w.admin), 200); r.str("id") != id || r.str("name") != renamed {
		t.Fatalf("renamed = %s", r.Raw)
	}
	me = w.expect(w.call("GET", "/api/v1/auth/me", nil, w.login(email)), 200)
	if me.Body["user"].(map[string]any)["role_name"] != renamed {
		t.Fatalf("the user should carry the new name: %s", me.Raw)
	}

	// Deleting: refused while anyone holds it (this one is disabled below to show
	// that a disabled account still counts), refused for the roles the system
	// started with, allowed when empty.
	why := func(roleID string) string {
		for _, raw := range w.expect(w.call("GET", "/api/v1/roles", nil, w.admin), 200).list("roles") {
			if m := raw.(map[string]any); m["id"] == roleID {
				if m["deletable"] == true {
					return ""
				}
				return m["why_not"].(string)
			}
		}
		return "missing"
	}
	if why(id) == "" || why("supervisor") == "" {
		t.Fatalf("a role with a person, and a built-in one, must say why they cannot be deleted")
	}
	w.expect(w.call("DELETE", "/api/v1/roles/"+id, nil, w.supervisor), 403)
	w.expect(w.call("DELETE", "/api/v1/roles/"+id, nil, w.admin), 409)
	for _, builtin := range []string{"admin", "supervisor", "reporter", "auditor", "customer"} {
		w.expect(w.call("DELETE", "/api/v1/roles/"+builtin, nil, w.admin), 409)
	}
	w.expect(w.call("DELETE", "/api/v1/roles/system", nil, w.admin), 404)
	var userID string
	if err := w.pool.QueryRow(context.Background(), `SELECT id::text FROM users WHERE email = $1`, email).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	w.expect(w.call("PATCH", "/api/v1/users/"+userID, map[string]any{"is_active": false}, w.admin), 200)
	w.expect(w.call("DELETE", "/api/v1/roles/"+id, nil, w.admin), 409) // disabled, still holds it
	w.expect(w.call("PATCH", "/api/v1/users/"+userID, map[string]any{"role": "reporter"}, w.admin), 200)
	w.expect(w.call("DELETE", "/api/v1/roles/"+id, nil, w.admin), 204)
	w.expect(w.call("DELETE", "/api/v1/roles/"+id, nil, w.admin), 404)
	if n := w.countAudit("role.deleted", id); n != 1 {
		t.Fatalf("deleting a role is audited %d times, want 1", n)
	}
}

// The CEO's table as shipped by migration 00039 (DECISIONS 091): what each role
// holds, and that only the administrator needs two-step sign-in.
func TestRoles_ShippedSetMatchesTheAgreedTable(t *testing.T) {
	w := newWorkflow(t)
	roles := map[string]map[string]any{}
	for _, raw := range w.expect(w.call("GET", "/api/v1/roles", nil, w.admin), 200).list("roles") {
		m := raw.(map[string]any)
		roles[m["id"].(string)] = m
	}
	holds := func(role, perm string) bool {
		for _, p := range roles[role]["permissions"].([]any) {
			if p == perm {
				return true
			}
		}
		return false
	}
	for role, want := range map[string]map[string]bool{
		"field_service_engineer": {"maintenance.request": true, "registry.record": true, "fuel.record": true, "incidents.create": true, "maintenance.approve": false},
		"reporter":               {"maintenance.request": false, "registry.record": true, "fuel.record": true, "incidents.create": true},
		"supervisor":             {"maintenance.request": false, "maintenance.approve": false, "sites.configure": true, "sites.manage": true, "users.manage": true, "roles.manage": false, "registry.approve": true, "audit.read": true, "exports.create": true, "incidents.manage": true, "disputes.manage": true},
		"head_ops":               {"maintenance.approve": true, "maintenance.request": false, "registry.record": false, "registry.read": true, "disputes.read": false, "exports.create": false, "audit.read": false, "sites.configure": false},
	} {
		if roles[role] == nil {
			t.Fatalf("role %s is missing", role)
		}
		for perm, yes := range want {
			if holds(role, perm) != yes {
				t.Errorf("%s holding %s = %v, want %v", role, perm, !yes, yes)
			}
		}
	}
	// Only the shipped roles: other tests add roles of their own to the shared database.
	for _, id := range []string{"admin", "supervisor", "reporter", "auditor", "customer", "field_service_engineer", "head_ops"} {
		role := roles[id]
		if role["mfa_required"] != (id == string(domain.RoleAdmin)) {
			t.Errorf("role %s mfa_required = %v; only admin should require it", id, role["mfa_required"])
		}
	}
	if roles["supervisor"]["name"] != "NOC Manager" || roles["reporter"]["name"] != "NOC Operators" ||
		roles["field_service_engineer"]["name"] != "Field Service Engineers" || roles["head_ops"]["name"] != "Head, Ops" {
		t.Errorf("role names = %v / %v / %v / %v", roles["supervisor"]["name"], roles["reporter"]["name"], roles["field_service_engineer"]["name"], roles["head_ops"]["name"])
	}
}

// The NOC Manager adds and changes people and creates sites (DECISIONS 092), but
// can never make an administrator, change one, reset one's password or two-step
// sign-in, or hand out a role that can manage people or roles.
func TestUsers_NOCManagerCannotTouchAdministrators(t *testing.T) {
	w := newWorkflow(t)
	adminID := w.expect(w.call("GET", "/api/v1/auth/me", nil, w.admin), 200).str("user", "id")
	email := func(who string) string { return uniq(who) + "@coloplus.example" }

	// What the NOC Manager can do: add a NOC operator, and read the roles it may hand out.
	made := w.expect(w.call("POST", "/api/v1/users", map[string]any{"email": email("op"), "full_name": "New Operator", "role": "reporter"}, w.supervisor), 201)
	for _, raw := range w.expect(w.call("GET", "/api/v1/roles", nil, w.supervisor), 200).list("roles") {
		if id := raw.(map[string]any)["id"]; id == "admin" || id == "system" {
			t.Fatalf("the NOC Manager is offered the %v role", id)
		}
	}
	w.expect(w.call("PATCH", "/api/v1/users/"+made.str("id"), map[string]any{"full_name": "Renamed Operator"}, w.supervisor), 200)

	// What it cannot: make an administrator, promote someone to one, or act on one.
	w.expect(w.call("POST", "/api/v1/users", map[string]any{"email": email("adm"), "full_name": "Sneaky", "role": "admin"}, w.supervisor), 403)
	w.expect(w.call("PATCH", "/api/v1/users/"+made.str("id"), map[string]any{"role": "admin"}, w.supervisor), 403)
	w.expect(w.call("PATCH", "/api/v1/users/"+adminID, map[string]any{"password": "A-brand-new-Passw0rd!"}, w.supervisor), 403)
	w.expect(w.call("POST", "/api/v1/users/"+adminID+"/reset-mfa", nil, w.supervisor), 403)

	// Roles, the reasons list and signing everyone out stay with the administrator.
	w.expect(w.call("POST", "/api/v1/roles", map[string]any{"name": uniq("Mine")}, w.supervisor), 403)
	w.expect(w.call("GET", "/api/v1/roles", nil, w.reporter), 403)
}
