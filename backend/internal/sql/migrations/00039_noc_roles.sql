-- +goose Up
-- The four Coloplus-side roles from the CEO's permission table (DECISIONS 091),
-- and two-step sign-in for the administrator only, for now. All of it is data the
-- administrator can change afterwards in Settings, Roles and access.
--
-- supervisor becomes "NOC Manager" and reporter "NOC Operators" (ids stay, so
-- every person keeps their role). Two roles are new: Field Service Engineers and
-- Head, Ops. admin, customer and auditor keep what they hold.

UPDATE roles SET name = 'NOC Manager'   WHERE id = 'supervisor';
UPDATE roles SET name = 'NOC Operators' WHERE id = 'reporter';

INSERT INTO roles (id, name, mfa_required) VALUES
    ('field_service_engineer', 'Field Service Engineers', false),
    ('head_ops',               'Head, Ops',               false)
ON CONFLICT (id) DO NOTHING;

-- NOC Manager: no planned-maintenance request or approval (Head, Ops approves),
-- no editing of sites or their operating values (administrator only); reads the
-- audit log.
DELETE FROM role_permissions
 WHERE role_id = 'supervisor'
   AND permission_id IN ('maintenance.request', 'maintenance.approve', 'sites.configure', 'sites.manage');
INSERT INTO role_permissions (role_id, permission_id) VALUES ('supervisor', 'audit.read')
ON CONFLICT DO NOTHING;

-- NOC Operators: Field Service Engineers request planned maintenance, they do not.
DELETE FROM role_permissions WHERE role_id = 'reporter' AND permission_id = 'maintenance.request';

-- Field Service Engineers: what the NOC Operators hold, plus requesting planned maintenance.
INSERT INTO role_permissions (role_id, permission_id)
SELECT 'field_service_engineer', permission_id FROM role_permissions WHERE role_id = 'reporter'
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (role_id, permission_id) VALUES ('field_service_engineer', 'maintenance.request')
ON CONFLICT DO NOTHING;

-- Head, Ops: reads, and approves planned maintenance (never their own request).
INSERT INTO role_permissions (role_id, permission_id) VALUES
    ('head_ops', 'registry.read'),
    ('head_ops', 'registry.detail'),
    ('head_ops', 'sites.read'),
    ('head_ops', 'fuel.read'),
    ('head_ops', 'incidents.read'),
    ('head_ops', 'maintenance.read'),
    ('head_ops', 'maintenance.approve'),
    ('head_ops', 'alerts.read'),
    ('head_ops', 'reports.read')
ON CONFLICT DO NOTHING;

-- Two-step sign-in: the administrator only, for now. People who already turned it
-- on keep being asked for the code at sign-in.
UPDATE roles SET mfa_required = (id = 'admin');

-- +goose Down
-- Data only; nothing to undo safely.
SELECT 1;
