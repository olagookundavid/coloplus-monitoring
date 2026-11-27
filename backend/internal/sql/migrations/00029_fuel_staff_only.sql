-- +goose Up
-- Fuel is Coloplus's own working figure (DECISIONS 074): the customer roles no
-- longer read it. The customer app already hid it; this makes the API agree, so
-- the estimate cannot be read by calling the API directly.
DELETE FROM role_permissions
 WHERE permission_id = 'fuel.read' AND role_id IN ('viewer', 'reviewer');

-- +goose Down
INSERT INTO role_permissions (role_id, permission_id) VALUES
    ('viewer',   'fuel.read'),
    ('reviewer', 'fuel.read')
ON CONFLICT DO NOTHING;
