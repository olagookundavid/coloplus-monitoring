package services

import (
	"context"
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

// List returns every role and the permission catalogue.
func (s *RoleService) List(ctx context.Context, actor domain.Actor) (RoleList, error) {
	if err := s.check(actor); err != nil {
		return RoleList{}, err
	}
	roles, err := s.roles.Roles(ctx)
	if err != nil {
		return RoleList{}, err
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
			out = role
			return nil
		}
		if err := s.roles.SetPermissions(ctx, roleID, want); err != nil {
			return err
		}
		if out, err = s.roles.Role(ctx, roleID, false); err != nil {
			return err
		}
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
			out = role
			return nil
		}
		if err := s.roles.SetMFARequired(ctx, roleID, required); err != nil {
			return err
		}
		role.MFARequired = required
		out = role
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "role.mfa_changed", EntityType: "role", EntityID: roleID,
			Metadata: map[string]any{"role": roleID, "mfa_required": required},
		})
	})
	return out, err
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
