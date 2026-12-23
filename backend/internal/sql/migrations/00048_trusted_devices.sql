-- +goose Up
-- "Remember this device": a person who has just passed the authenticator step
-- may ask for this browser to skip it next time, for a fixed period
-- (DECISIONS 105). The browser holds a random secret in an HttpOnly cookie; only
-- its hash is stored. The password is still asked every time. A password change,
-- reset or two-step reset ends these like it ends sessions (users.password_changed_at).
CREATE TABLE trusted_devices (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash   TEXT        NOT NULL UNIQUE,
    label        TEXT        NOT NULL DEFAULT '',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at TIMESTAMPTZ,
    expires_at   TIMESTAMPTZ NOT NULL,
    revoked_at   TIMESTAMPTZ
);

CREATE INDEX trusted_devices_user_idx ON trusted_devices (user_id, created_at DESC);

-- +goose Down
DROP TABLE trusted_devices;
