-- +goose Up
-- Automatic daily close (decision 083). From a site's registry start date its
-- days are closed by the system at 00:10 Lagos time, from the registry, with no
-- one drafting, submitting or approving them. A report closed that way (or
-- revised that way when a late entry changes a closed day) needs an author, and
-- the author is not a person: this account. It is inactive, has no permissions
-- and no usable password, and is never listed or editable like a person; its
-- name is what shows beside such a report.
INSERT INTO roles (id, name, mfa_required) VALUES ('system', 'System', FALSE);

INSERT INTO users (id, email, full_name, password_hash, role_id, is_active)
VALUES ('00000000-0000-4000-8000-000000000001', 'automatic@system.invalid', 'Coloplus (automatic)', '!', 'system', FALSE);

-- A registry day that was closed by the system has no reviewing person: the
-- reviewer column stays empty and the report says how it was closed.
-- +goose Down
DELETE FROM users WHERE id = '00000000-0000-4000-8000-000000000001' AND NOT EXISTS (
    SELECT 1 FROM daily_reports WHERE author_id = '00000000-0000-4000-8000-000000000001');
DELETE FROM roles WHERE id = 'system' AND NOT EXISTS (SELECT 1 FROM users WHERE role_id = 'system');
