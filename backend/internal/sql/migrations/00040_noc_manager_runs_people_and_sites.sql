-- +goose Up
-- The NOC Manager runs the people and the sites (owner direction, DECISIONS 092):
-- adds and changes the NOC team and customer users, creates and edits sites and
-- sets their operating values. They stay scoped to the sites they are assigned,
-- and a site they create is assigned to them. What they cannot do is
-- decided in code, not here: they cannot make, change or reset anyone whose role
-- can manage people or roles (an administrator), and roles stay with the
-- administrator. The administrator can still change all of it in Settings, Roles
-- and access.
INSERT INTO role_permissions (role_id, permission_id) VALUES
    ('supervisor', 'users.manage'),
    ('supervisor', 'sites.manage'),
    ('supervisor', 'sites.configure')
ON CONFLICT DO NOTHING;

-- +goose Down
-- Data only; nothing to undo safely.
SELECT 1;
