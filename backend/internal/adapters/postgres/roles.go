package postgres

import (
	"context"
	"fmt"
	"sort"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
	"coloplus-backend/internal/ports"
)

// RoleRepository reads and edits what each role holds.
type RoleRepository struct{ db *DB }

func NewRoleRepository(db *DB) *RoleRepository { return &RoleRepository{db: db} }

var _ ports.RoleRepository = (*RoleRepository)(nil)

func (r *RoleRepository) Roles(ctx context.Context) ([]domain.RoleInfo, error) {
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT ro.id, ro.name, ro.mfa_required,
		        (SELECT count(*) FROM users u WHERE u.role_id = ro.id AND u.is_active),
		        (SELECT count(*) FROM users u WHERE u.role_id = ro.id),
		        (SELECT count(DISTINCT sr.site_id) FROM site_alert_rule_roles sr WHERE sr.role_id = ro.id)
		   FROM roles ro WHERE ro.id <> 'system' ORDER BY ro.name`)
	if err != nil {
		return nil, mapErr(err, "")
	}
	defer rows.Close()
	var out []domain.RoleInfo
	for rows.Next() {
		var ri domain.RoleInfo
		if err := rows.Scan(&ri.ID, &ri.Name, &ri.MFARequired, &ri.UserCount, &ri.TotalUsers, &ri.AlertSites); err != nil {
			return nil, err
		}
		out = append(out, ri)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	prows, err := r.db.q(ctx).Query(ctx, `SELECT role_id, permission_id FROM role_permissions ORDER BY role_id, permission_id`)
	if err != nil {
		return nil, mapErr(err, "")
	}
	defer prows.Close()
	byRole := map[string][]string{}
	for prows.Next() {
		var role, perm string
		if err := prows.Scan(&role, &perm); err != nil {
			return nil, err
		}
		byRole[role] = append(byRole[role], perm)
	}
	for i := range out {
		out[i].Permissions = byRole[out[i].ID]
		if out[i].Permissions == nil {
			out[i].Permissions = []string{}
		}
	}
	return out, prows.Err()
}

func (r *RoleRepository) Role(ctx context.Context, id string, forUpdate bool) (domain.RoleInfo, error) {
	q := `SELECT id, name, mfa_required FROM roles WHERE id = $1`
	if forUpdate {
		q += ` FOR UPDATE`
	}
	var ri domain.RoleInfo
	if err := r.db.q(ctx).QueryRow(ctx, q, id).Scan(&ri.ID, &ri.Name, &ri.MFARequired); err != nil {
		return ri, mapErr(err, "")
	}
	if err := r.db.q(ctx).QueryRow(ctx,
		`SELECT count(*) FILTER (WHERE is_active), count(*) FROM users WHERE role_id = $1`, id).Scan(&ri.UserCount, &ri.TotalUsers); err != nil {
		return ri, mapErr(err, "")
	}
	if err := r.db.q(ctx).QueryRow(ctx,
		`SELECT count(DISTINCT site_id) FROM site_alert_rule_roles WHERE role_id = $1`, id).Scan(&ri.AlertSites); err != nil {
		return ri, mapErr(err, "")
	}
	rows, err := r.db.q(ctx).Query(ctx, `SELECT permission_id FROM role_permissions WHERE role_id = $1 ORDER BY permission_id`, id)
	if err != nil {
		return ri, mapErr(err, "")
	}
	defer rows.Close()
	ri.Permissions = []string{}
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err != nil {
			return ri, err
		}
		ri.Permissions = append(ri.Permissions, p)
	}
	return ri, rows.Err()
}

func (r *RoleRepository) Permissions(ctx context.Context) ([]domain.PermissionInfo, error) {
	rows, err := r.db.q(ctx).Query(ctx, `SELECT id, description FROM permissions ORDER BY id`)
	if err != nil {
		return nil, mapErr(err, "")
	}
	defer rows.Close()
	var out []domain.PermissionInfo
	for rows.Next() {
		var p domain.PermissionInfo
		if err := rows.Scan(&p.ID, &p.Description); err != nil {
			return nil, err
		}
		p.Group = domain.PermissionGroup(p.ID)
		p.Locked = domain.PermissionLocked(p.ID)
		p.RequiredFor = domain.PermissionRequiredFor(p.ID)
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	domain.SortCatalogue(out)
	return out, nil
}

func (r *RoleRepository) SetPermissions(ctx context.Context, roleID string, permissions []string) error {
	q := r.db.q(ctx)
	if _, err := q.Exec(ctx, `DELETE FROM role_permissions WHERE role_id = $1`, roleID); err != nil {
		return mapErr(err, "")
	}
	sort.Strings(permissions)
	for _, p := range permissions {
		if _, err := q.Exec(ctx, `INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, roleID, p); err != nil {
			return mapErr(err, fmt.Sprintf("permission %s", p))
		}
	}
	return nil
}

func (r *RoleRepository) SetMFARequired(ctx context.Context, roleID string, required bool) error {
	_, err := r.db.q(ctx).Exec(ctx, `UPDATE roles SET mfa_required = $2 WHERE id = $1`, roleID, required)
	return mapErr(err, "")
}

func (r *RoleRepository) CreateRole(ctx context.Context, id, name string) error {
	_, err := r.db.q(ctx).Exec(ctx, `INSERT INTO roles (id, name, mfa_required) VALUES ($1, $2, false)`, id, name)
	return mapErr(err, "role")
}

func (r *RoleRepository) RenameRole(ctx context.Context, id, name string) error {
	tag, err := r.db.q(ctx).Exec(ctx, `UPDATE roles SET name = $2 WHERE id = $1`, id, name)
	if err != nil {
		return mapErr(err, "role")
	}
	if tag.RowsAffected() == 0 {
		return apperrors.ErrNotFound
	}
	return nil
}

func (r *RoleRepository) DeleteRole(ctx context.Context, id string) error {
	if _, err := r.db.q(ctx).Exec(ctx, `DELETE FROM role_permissions WHERE role_id = $1`, id); err != nil {
		return mapErr(err, "")
	}
	tag, err := r.db.q(ctx).Exec(ctx, `DELETE FROM roles WHERE id = $1`, id)
	if err != nil {
		return mapErr(err, "role")
	}
	if tag.RowsAffected() == 0 {
		return apperrors.ErrNotFound
	}
	return nil
}

func (r *RoleRepository) RolesExist(ctx context.Context, ids []string) (bool, error) {
	if len(ids) == 0 {
		return true, nil
	}
	var n int
	if err := r.db.q(ctx).QueryRow(ctx, `SELECT count(*) FROM roles WHERE id = ANY($1::text[])`, ids).Scan(&n); err != nil {
		return false, mapErr(err, "")
	}
	return n == len(ids), nil
}

func (r *RoleRepository) UsersInRoles(ctx context.Context, roleIDs []string, siteID string) ([]domain.User, error) {
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT `+userColumns+` FROM users
		 WHERE is_active AND role_id = ANY($1::text[])
		   AND (EXISTS (SELECT 1 FROM role_permissions rs WHERE rs.role_id = users.role_id AND rs.permission_id = 'sites.all')
		        OR EXISTS (SELECT 1 FROM user_sites us WHERE us.user_id = users.id AND us.site_id = $2::uuid))
		 ORDER BY email`, roleIDs, siteID)
	if err != nil {
		return nil, mapErr(err, "")
	}
	defer rows.Close()
	users := []domain.User{}
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, fmt.Errorf("scanning user: %w", err)
		}
		users = append(users, u)
	}
	return users, rows.Err()
}
