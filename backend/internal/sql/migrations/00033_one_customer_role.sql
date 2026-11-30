-- +goose Up
-- One customer role (decision 080). The customer's people were split into a
-- viewer, who only looked, and a reviewer, who could also raise disputes and
-- decide site acceptance. There is now a single role, customer, holding the
-- reviewer's permissions. Everyone who was either becomes a customer; their
-- site scope and two-step sign-in setup stay as they were.
INSERT INTO roles (id, name, mfa_required)
SELECT 'customer', 'Customer', COALESCE(bool_or(mfa_required), TRUE)
  FROM roles WHERE id IN ('viewer', 'reviewer')
ON CONFLICT (id) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT DISTINCT 'customer', permission_id FROM role_permissions WHERE role_id IN ('viewer', 'reviewer')
ON CONFLICT DO NOTHING;

UPDATE users SET role_id = 'customer' WHERE role_id IN ('viewer', 'reviewer');

DELETE FROM roles WHERE id IN ('viewer', 'reviewer');

-- +goose Down
-- Not reversible: the split between viewer and reviewer is not kept.
SELECT 1;
