package services

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
	"coloplus-backend/internal/ports"
)

// RoleService lets the administrator decide what each role may do (decision
// 087). A role is a named set of permissions, and the code checks permissions,
// never role names, so a change takes effect on the person's next request. What
// stays fixed is in domain/role.go: the administrator keeps what it needs to run
// the system, and the two permissions that mark the customer's limited view and
// the right to edit roles cannot move. Nobody approves their own work whatever
// they hold: that rule lives in each approval, not in the permissions.
type RoleService struct {
	roles ports.RoleRepository
	tx    ports.TxManager
	audit *AuditService
}

func NewRoleService(roles ports.RoleRepository, tx ports.TxManager, audit *AuditService) *RoleService {
	return &RoleService{roles: roles, tx: tx, audit: audit}
}

// RoleList is the roles with the catalogue of permissions they are made from.
type RoleList struct {
	Roles       []domain.RoleInfo
	Permissions []domain.PermissionInfo
}

func (s *RoleService) check(actor domain.Actor) error {
	if !actor.Can(domain.PermRolesManage) {
		return apperrors.ErrForbidden
	}
	return nil
}

// List returns every role and the permission catalogue to the administrator.
// A person who manages people but not roles (the NOC Manager) gets only the roles
// they may hand out, without the catalogue: what the Users screens need to fill
// a role dropdown, see domain.CanManageRole.
func (s *RoleService) List(ctx context.Context, actor domain.Actor) (RoleList, error) {
	if !actor.Can(domain.PermRolesManage) && !actor.Can(domain.PermUsersManage) {
		return RoleList{}, apperrors.ErrForbidden
	}
	roles, err := s.roles.Roles(ctx)
	if err != nil {
		return RoleList{}, err
	}
	if !actor.Can(domain.PermRolesManage) {
		allowed := roles[:0]
		for _, r := range roles {
			if r.ID != string(domain.RoleSystem) && domain.CanManageRole(actor, r.Permissions) {
				allowed = append(allowed, r)
			}
		}
		for i := range allowed {
			decorateRole(&allowed[i])
		}
		return RoleList{Roles: allowed}, nil
	}
	for i := range roles {
		decorateRole(&roles[i])
	}
	perms, err := s.roles.Permissions(ctx)
	if err != nil {
		return RoleList{}, err
	}
	return RoleList{Roles: roles, Permissions: perms}, nil
}

// SetPermissions replaces what a role holds, in one transaction with its audit
// row, and returns the role as it now stands.
func (s *RoleService) SetPermissions(ctx context.Context, actor domain.Actor, roleID string, want []string) (domain.RoleInfo, error) {
	if err := s.check(actor); err != nil {
		return domain.RoleInfo{}, err
	}
	if roleID == string(domain.RoleSystem) {
		return domain.RoleInfo{}, apperrors.ErrNotFound
	}
	want = cleanIDs(want)
	catalogue, err := s.roles.Permissions(ctx)
	if err != nil {
		return domain.RoleInfo{}, err
	}
	known := make(map[string]bool, len(catalogue))
	for _, p := range catalogue {
		known[p.ID] = true
	}
	var unknown []string
	for _, id := range want {
		if !known[id] {
			unknown = append(unknown, id)
		}
	}
	if len(unknown) > 0 {
		return domain.RoleInfo{}, invalid("not a permission: %s", strings.Join(unknown, ", "))
	}
	var out domain.RoleInfo
	err = s.tx.WithTx(ctx, func(ctx context.Context) error {
		role, err := s.roles.Role(ctx, roleID, true)
		if err != nil {
			return err
		}
		if why := domain.CheckRoleChange(roleID, role.Permissions, want); why != "" {
			return invalid("%s", why)
		}
		added, removed := domain.Diff(role.Permissions, want)
		if len(added) == 0 && len(removed) == 0 {
			decorateRole(&role)
			out = role
			return nil
		}
		if err := s.roles.SetPermissions(ctx, roleID, want); err != nil {
			return err
		}
		if out, err = s.roles.Role(ctx, roleID, false); err != nil {
			return err
		}
		decorateRole(&out)
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "role.permissions_changed", EntityType: "role", EntityID: roleID,
			Metadata: map[string]any{"role": roleID, "added": added, "removed": removed},
		})
	})
	return out, err
}

// SetMFARequired decides whether the people in a role must use two-step sign-in.
// The administrator's own role always does.
func (s *RoleService) SetMFARequired(ctx context.Context, actor domain.Actor, roleID string, required bool) (domain.RoleInfo, error) {
	if err := s.check(actor); err != nil {
		return domain.RoleInfo{}, err
	}
	if roleID == string(domain.RoleSystem) {
		return domain.RoleInfo{}, apperrors.ErrNotFound
	}
	if roleID == string(domain.RoleAdmin) && !required {
		return domain.RoleInfo{}, invalid("the administrator role always uses two-step sign-in")
	}
	var out domain.RoleInfo
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		role, err := s.roles.Role(ctx, roleID, true)
		if err != nil {
			return err
		}
		if role.MFARequired == required {
			decorateRole(&role)
			out = role
			return nil
		}
		if err := s.roles.SetMFARequired(ctx, roleID, required); err != nil {
			return err
		}
		role.MFARequired = required
		decorateRole(&role)
		out = role
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "role.mfa_changed", EntityType: "role", EntityID: roleID,
			Metadata: map[string]any{"role": roleID, "mfa_required": required},
		})
	})
	return out, err
}

// decorateRole fills in what the screen needs to know about deleting a role.
func decorateRole(r *domain.RoleInfo) {
	r.Builtin = domain.IsBuiltinRole(r.ID)
	switch {
	case r.Builtin:
		r.WhyNotDeletable = "This is one of the roles the system started with. It can be renamed and changed, but not deleted."
	case r.TotalUsers > 0:
		r.WhyNotDeletable = fmt.Sprintf("%s hold this role, disabled accounts included. Move them to another role first.", peopleWords(r.TotalUsers))
	case r.AlertSites > 0:
		r.WhyNotDeletable = fmt.Sprintf("%s email this role in an alert. Change those first.", sitesWords(r.AlertSites))
	}
}

func peopleWords(n int) string {
	if n == 1 {
		return "1 person"
	}
	return fmt.Sprintf("%d people", n)
}

func sitesWords(n int) string {
	if n == 1 {
		return "1 site"
	}
	return fmt.Sprintf("%d sites", n)
}

// uniqueRoleName checks that no other role already has the name, ignoring case.
func (s *RoleService) uniqueRoleName(ctx context.Context, name, exceptID string) error {
	roles, err := s.roles.Roles(ctx)
	if err != nil {
		return err
	}
	for _, r := range roles {
		if r.ID != exceptID && strings.EqualFold(r.Name, name) {
			return conflict("there is already a role called %q", r.Name)
		}
	}
	return nil
}

// Create adds a role. It starts with no permissions, or with a copy of another
// role's (the locked ones are never copied), and does not need two-step
// sign-in until the administrator says so. Its id is made from its name.
func (s *RoleService) Create(ctx context.Context, actor domain.Actor, name, copyFrom string) (domain.RoleInfo, error) {
	if err := s.check(actor); err != nil {
		return domain.RoleInfo{}, err
	}
	name, err := domain.CleanRoleName(name)
	if err != nil {
		return domain.RoleInfo{}, invalid("%s", err.Error())
	}
	copyFrom = strings.TrimSpace(copyFrom)
	if copyFrom == string(domain.RoleSystem) {
		return domain.RoleInfo{}, invalid("choose one of the listed roles to start from")
	}
	var out domain.RoleInfo
	err = s.tx.WithTx(ctx, func(ctx context.Context) error {
		if err := s.uniqueRoleName(ctx, name, ""); err != nil {
			return err
		}
		var start []string
		if copyFrom != "" {
			src, err := s.roles.Role(ctx, copyFrom, false)
			if err != nil {
				if errors.Is(err, apperrors.ErrNotFound) {
					return invalid("choose one of the listed roles to start from")
				}
				return err
			}
			start = domain.CopyablePermissions(src.Permissions)
		}
		id, err := s.freeRoleID(ctx, domain.RoleSlug(name))
		if err != nil {
			return err
		}
		if err := s.roles.CreateRole(ctx, id, name); err != nil {
			return err
		}
		if len(start) > 0 {
			if err := s.roles.SetPermissions(ctx, id, start); err != nil {
				return err
			}
		}
		if out, err = s.roles.Role(ctx, id, false); err != nil {
			return err
		}
		decorateRole(&out)
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "role.created", EntityType: "role", EntityID: id,
			Metadata: map[string]any{"role": id, "name": name, "copied_from": copyFrom, "permissions": len(start)},
		})
	})
	return out, err
}

// freeRoleID returns the slug, or the slug with a number after it, that no role
// has yet. The id of the system account's role is never handed out.
func (s *RoleService) freeRoleID(ctx context.Context, slug string) (string, error) {
	for n := 1; n < 100; n++ {
		id := slug
		if n > 1 {
			suffix := fmt.Sprintf("_%d", n)
			base := slug
			if len(base)+len(suffix) > 40 {
				base = strings.TrimRight(base[:40-len(suffix)], "_")
			}
			id = base + suffix
		}
		if id == string(domain.RoleSystem) {
			continue
		}
		taken, err := s.roles.RolesExist(ctx, []string{id})
		if err != nil {
			return "", err
		}
		if !taken {
			return id, nil
		}
	}
	return "", invalid("choose a different name for the role")
}

// Rename changes a role's display name. The id never changes, so nothing that
// refers to the role is affected.
func (s *RoleService) Rename(ctx context.Context, actor domain.Actor, roleID, name string) (domain.RoleInfo, error) {
	if err := s.check(actor); err != nil {
		return domain.RoleInfo{}, err
	}
	if roleID == string(domain.RoleSystem) {
		return domain.RoleInfo{}, apperrors.ErrNotFound
	}
	name, err := domain.CleanRoleName(name)
	if err != nil {
		return domain.RoleInfo{}, invalid("%s", err.Error())
	}
	var out domain.RoleInfo
	err = s.tx.WithTx(ctx, func(ctx context.Context) error {
		role, err := s.roles.Role(ctx, roleID, true)
		if err != nil {
			return err
		}
		if role.Name == name {
			decorateRole(&role)
			out = role
			return nil
		}
		if err := s.uniqueRoleName(ctx, name, roleID); err != nil {
			return err
		}
		if err := s.roles.RenameRole(ctx, roleID, name); err != nil {
			return err
		}
		from := role.Name
		role.Name = name
		decorateRole(&role)
		out = role
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "role.renamed", EntityType: "role", EntityID: roleID,
			Metadata: map[string]any{"role": roleID, "from": from, "to": name},
		})
	})
	return out, err
}

// Delete removes a role nobody holds. The roles the system started with, a role
// with any person (disabled ones too) and a role a site's alert rule names are
// refused, each with a sentence that says why.
func (s *RoleService) Delete(ctx context.Context, actor domain.Actor, roleID string) error {
	if err := s.check(actor); err != nil {
		return err
	}
	if roleID == string(domain.RoleSystem) {
		return apperrors.ErrNotFound
	}
	return s.tx.WithTx(ctx, func(ctx context.Context) error {
		role, err := s.roles.Role(ctx, roleID, true)
		if err != nil {
			return err
		}
		decorateRole(&role)
		if role.WhyNotDeletable != "" {
			return conflict("%s", role.WhyNotDeletable)
		}
		if err := s.roles.DeleteRole(ctx, roleID); err != nil {
			return err
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "role.deleted", EntityType: "role", EntityID: roleID,
			Metadata: map[string]any{"role": roleID, "name": role.Name, "permissions": len(role.Permissions)},
		})
	})
}

func cleanIDs(ids []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}
