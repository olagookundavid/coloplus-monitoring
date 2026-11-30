-- +goose Up
-- Everyone sees the registry's detail (decision 087): generator, grid, voltage
-- and fuel are shown to whoever holds registry.detail, and every role holds it
-- by default, the customer too (who also gets fuel.read back). The administrator
-- can now edit what each role holds, which is the roles.manage permission, held
-- by the administrator only. An alert can also go to everyone in chosen roles.
INSERT INTO permissions (id, description) VALUES
    ('registry.detail', 'See generator, grid, voltage and fuel detail on the registry'),
    ('roles.manage',    'Change which permissions each role holds');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, 'registry.detail' FROM roles r WHERE r.id IN ('admin', 'supervisor', 'reporter', 'auditor', 'customer')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, 'roles.manage' FROM roles r WHERE r.id = 'admin'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, 'fuel.read' FROM roles r WHERE r.id = 'customer'
ON CONFLICT DO NOTHING;

ALTER TABLE site_alert_rules DROP CONSTRAINT site_alert_rules_mode_check;
ALTER TABLE site_alert_rules ADD CONSTRAINT site_alert_rules_mode_check
    CHECK (mode IN ('supervisors', 'supervisors_and_reporters', 'selected', 'roles'));

CREATE TABLE site_alert_rule_roles (
    site_id UUID NOT NULL,
    kind    TEXT NOT NULL,
    role_id TEXT NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
    PRIMARY KEY (site_id, kind, role_id),
    FOREIGN KEY (site_id, kind) REFERENCES site_alert_rules (site_id, kind) ON DELETE CASCADE
);

-- +goose Down
DROP TABLE site_alert_rule_roles;
UPDATE site_alert_rules SET mode = 'supervisors' WHERE mode = 'roles';
ALTER TABLE site_alert_rules DROP CONSTRAINT site_alert_rules_mode_check;
ALTER TABLE site_alert_rules ADD CONSTRAINT site_alert_rules_mode_check
    CHECK (mode IN ('supervisors', 'supervisors_and_reporters', 'selected'));
DELETE FROM role_permissions WHERE permission_id IN ('registry.detail', 'roles.manage');
DELETE FROM role_permissions WHERE role_id = 'customer' AND permission_id = 'fuel.read';
DELETE FROM permissions WHERE id IN ('registry.detail', 'roles.manage');
