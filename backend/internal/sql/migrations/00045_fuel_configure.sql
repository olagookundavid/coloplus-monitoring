-- +goose Up
-- The Diesel Manager sets anything about a site's fuel (DECISIONS 100, amended):
-- the litres per running hour, the tank size and the low-diesel threshold, and
-- still not the voltage range or the registry start date. The permission added
-- in 00042 as fuel.threshold covered the threshold only, so it is replaced by
-- fuel.configure, with the same roles holding it.
INSERT INTO permissions (id, description) VALUES
    ('fuel.configure', 'Set a site''s fuel settings: litres per running hour, tank size and low-diesel threshold, within scope');

INSERT INTO role_permissions (role_id, permission_id)
SELECT role_id, 'fuel.configure' FROM role_permissions WHERE permission_id = 'fuel.threshold'
ON CONFLICT DO NOTHING;

-- Removing the permission removes its grants (ON DELETE CASCADE).
DELETE FROM permissions WHERE id = 'fuel.threshold';

-- +goose Down
-- Data only; nothing to undo safely.
SELECT 1;
