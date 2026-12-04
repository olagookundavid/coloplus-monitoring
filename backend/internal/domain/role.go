package domain

import (
	"fmt"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"
)

// RoleInfo is a role as the administrator edits it: who it is, how many people
// hold it and what it may do. Permissions are what the code checks; a role is
// only a named set of them (decision 087).
type RoleInfo struct {
	ID          string
	Name        string
	MFARequired bool
	// UserCount is the active people holding the role; TotalUsers counts disabled
	// accounts too, which also stop a role from being deleted.
	UserCount  int
	TotalUsers int
	// AlertSites is how many sites choose the role in an alert rule.
	AlertSites  int
	Permissions []string
	// Builtin roles are the ones the system started with; they can be renamed
	// and edited but never deleted.
	Builtin bool
	// WhyNotDeletable is empty when the role can be deleted.
	WhyNotDeletable string
}

// builtinRoles can be renamed and edited but not deleted: code and seed data
// refer to them (the first administrator, the customer's view, the system
// account), and a deployment may rely on the others.
var builtinRoles = map[string]bool{
	string(RoleAdmin): true, string(RoleSupervisor): true, string(RoleReporter): true,
	string(RoleAuditor): true, string(RoleCustomer): true, string(RoleSystem): true,
}

// IsBuiltinRole reports whether the role is one the system started with.
func IsBuiltinRole(id string) bool { return builtinRoles[id] }

const (
	minRoleName = 2
	maxRoleName = 60
	maxRoleID   = 40
)

// CleanRoleName trims a role's display name and checks its length.
func CleanRoleName(name string) (string, error) {
	name = strings.Join(strings.Fields(name), " ")
	n := utf8.RuneCountInString(name)
	if n < minRoleName || n > maxRoleName {
		return "", fmt.Errorf("the role name must be %d to %d characters", minRoleName, maxRoleName)
	}
	for _, r := range name {
		if unicode.IsControl(r) {
			return "", fmt.Errorf("the role name cannot contain control characters")
		}
	}
	return name, nil
}

// RoleSlug makes a role id from its name: lowercase letters, digits and
// underscores, starting with a letter, at most maxRoleID long.
func RoleSlug(name string) string {
	var b strings.Builder
	lastUnderscore := true
	for _, r := range strings.ToLower(name) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
			lastUnderscore = false
		default:
			if !lastUnderscore {
				b.WriteByte('_')
				lastUnderscore = true
			}
		}
	}
	slug := strings.Trim(b.String(), "_")
	if slug == "" || slug[0] < 'a' || slug[0] > 'z' {
		slug = "role_" + slug
		slug = strings.TrimRight(slug, "_")
	}
	if len(slug) > maxRoleID {
		slug = strings.TrimRight(slug[:maxRoleID], "_")
	}
	return slug
}

// CopyablePermissions are the permissions a new role may start with when it is
// made from another: everything except the locked ones.
func CopyablePermissions(from []string) []string {
	var out []string
	for _, id := range from {
		if !PermissionLocked(id) {
			out = append(out, id)
		}
	}
	return out
}

// PermissionInfo is one permission in the catalogue.
type PermissionInfo struct {
	ID          string
	Description string
	// Group is the area it belongs to, for laying the catalogue out.
	Group string
	// Locked permissions cannot be added to or removed from any role.
	Locked bool
	// RequiredFor lists roles that always keep it.
	RequiredFor []string
}

// permissionGroups names the area of each permission prefix, in the order the
// areas are listed.
var permissionGroups = []struct{ Prefix, Name string }{
	{"users", "Users"},
	{"roles", "Roles"},
	{"sites", "Sites"},
	{"reports", "Daily reports"},
	{"incidents", "Incidents"},
	{"registry", "Uptime registry"},
	{"fuel", "Fuel"},
	{"disputes", "Disputes"},
	{"tickets", "Tickets"},
	{"acceptance", "Site acceptance"},
	{"maintenance", "Planned maintenance"},
	{"exports", "Exports and calculation runs"},
	{"alerts", "Alerts"},
	{"audit", "Audit log"},
	{"periods", "Reporting periods"},
	{"notifications", "Email log"},
	{"published", "Customer view"},
}

// PermissionGroup names the area a permission belongs to.
func PermissionGroup(id string) string {
	prefix := id
	if i := strings.IndexByte(id, '.'); i >= 0 {
		prefix = id[:i]
	}
	for _, g := range permissionGroups {
		if g.Prefix == prefix {
			return g.Name
		}
	}
	return "Other"
}

// GroupOrder is the position of an area in the catalogue.
func GroupOrder(group string) int {
	for i, g := range permissionGroups {
		if g.Name == group {
			return i
		}
	}
	return len(permissionGroups)
}

// SortCatalogue puts the permissions in area order, then by id.
func SortCatalogue(list []PermissionInfo) {
	sort.SliceStable(list, func(i, j int) bool {
		a, b := GroupOrder(list[i].Group), GroupOrder(list[j].Group)
		if a != b {
			return a < b
		}
		return list[i].ID < list[j].ID
	})
}

// adminRequired are what the administrator role can never lose, so the system
// cannot lock itself out of managing people, roles and sites.
var adminRequired = []string{string(PermUsersManage), string(PermRolesManage), string(PermSitesAll)}

// PermissionLocked says whether a permission is fixed for every role and why.
// published.read marks the customer's limited view of records (the code that
// builds the customer's responses keys off it), and roles.manage stays with the
// administrator, so neither is movable.
func PermissionLocked(id string) bool {
	return id == string(PermPublishedRead) || id == string(PermRolesManage)
}

// PermissionRequiredFor lists the roles that always keep a permission.
func PermissionRequiredFor(id string) []string {
	for _, p := range adminRequired {
		if p == id {
			return []string{string(RoleAdmin)}
		}
	}
	return nil
}

// CheckRoleChange says why a role may not be changed from have to want, or ""
// when it may. Adding or removing a locked permission is refused, and the
// administrator keeps what it needs to run the system.
func CheckRoleChange(roleID string, have, want []string) string {
	haveSet, wantSet := toSet(have), toSet(want)
	for id := range wantSet {
		if !haveSet[id] && PermissionLocked(id) {
			return fmt.Sprintf("%s cannot be given to a role", id)
		}
	}
	for id := range haveSet {
		if !wantSet[id] && PermissionLocked(id) {
			return fmt.Sprintf("%s cannot be taken away from a role", id)
		}
	}
	if roleID == string(RoleAdmin) {
		for _, id := range adminRequired {
			if !wantSet[id] {
				return fmt.Sprintf("the administrator role always keeps %s", id)
			}
		}
	}
	return ""
}

// Diff returns what was added and what was removed going from have to want.
func Diff(have, want []string) (added, removed []string) {
	haveSet, wantSet := toSet(have), toSet(want)
	for id := range wantSet {
		if !haveSet[id] {
			added = append(added, id)
		}
	}
	for id := range haveSet {
		if !wantSet[id] {
			removed = append(removed, id)
		}
	}
	sort.Strings(added)
	sort.Strings(removed)
	return added, removed
}

func toSet(ids []string) map[string]bool {
	out := make(map[string]bool, len(ids))
	for _, id := range ids {
		out[id] = true
	}
	return out
}

// CanManageRole says whether actor may create, change or reset people in a role
// that holds the given permissions. Whoever can manage roles (the administrator)
// may do it for every role; whoever can only manage people may not touch anyone
// whose role can itself manage people or roles, so they can never make an
// administrator, reset one's password or take over their account.
func CanManageRole(actor Actor, rolePerms []string) bool {
	if actor.Can(PermRolesManage) {
		return true
	}
	for _, p := range rolePerms {
		if p == string(PermUsersManage) || p == string(PermRolesManage) {
			return false
		}
	}
	return true
}
