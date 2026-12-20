-- +goose Up
-- Diesel Manager (DECISIONS 100): sees every site, records the diesel put into a
-- site's tank (a delivery or a tank reading), voids a mistaken fuel entry and
-- sets each site's low-diesel threshold. A new narrow permission carries the
-- threshold, so setting it does not also let a person change the voltage range,
-- the tank size or the litres per hour (those stay with sites.configure).
-- Everything here is data the administrator can change in Settings, Roles and access.
INSERT INTO permissions (id, description) VALUES
    ('fuel.threshold', 'Set a site''s low-diesel threshold (litres), within scope');

INSERT INTO roles (id, name, mfa_required) VALUES ('diesel_manager', 'Diesel Manager', false)
ON CONFLICT (id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id) VALUES
    ('diesel_manager', 'sites.all'),
    ('diesel_manager', 'sites.read'),
    ('diesel_manager', 'registry.read'),
    ('diesel_manager', 'registry.detail'),
    ('diesel_manager', 'fuel.read'),
    ('diesel_manager', 'fuel.record'),
    ('diesel_manager', 'fuel.manage'),
    ('diesel_manager', 'fuel.threshold'),
    ('diesel_manager', 'alerts.read'),
    -- Whoever already runs a site's operating values may keep setting the threshold.
    ('admin', 'fuel.threshold'),
    ('supervisor', 'fuel.threshold')
ON CONFLICT DO NOTHING;

-- +goose Down
-- Data only; nothing to undo safely.
SELECT 1;
