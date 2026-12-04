-- Hand-over wipe: removes every piece of data except one administrator account,
-- in ONE transaction (all or nothing). Run through deploy/wipe-data.sh, which
-- takes a backup first. Not a migration: it never runs by itself.
--
-- Kept:    the schema, goose_db_version, roles, permissions, role_permissions,
--          the downtime reasons list, the automatic-close system account, and
--          the one administrator named in :admin_email (with their two-step
--          sign-in setup and recovery codes).
-- Removed: every other user, all sites, registry entries, incidents, reports,
--          fuel, maintenance, disputes, tickets, acceptances, alerts, the email
--          outbox, exports, attachments records and the audit log.
--
-- TRUNCATE does not fire the append-only row guards, which is why the audit log
-- and registry can be cleared here and nowhere else. Files in Cloudflare R2
-- (attachments, issued exports) are NOT touched by this script.
\set ON_ERROR_STOP on

BEGIN;

SELECT set_config('wipe.admin', lower(:'admin_email'), true);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM users
                   WHERE lower(email) = current_setting('wipe.admin')
                     AND role_id = 'admin' AND is_active) THEN
        RAISE EXCEPTION 'no active administrator with the email %; nothing was changed',
            current_setting('wipe.admin');
    END IF;
END $$;

\echo Before:
SELECT (SELECT count(*) FROM users)   AS users,
       (SELECT count(*) FROM sites)   AS sites,
       (SELECT count(*) FROM registry_events) AS registry_entries,
       (SELECT count(*) FROM incidents) AS incidents,
       (SELECT count(*) FROM audit_log) AS audit_rows;

-- Every table except the ones kept. One TRUNCATE without CASCADE: if a kept
-- table pointed at a truncated one, Postgres refuses instead of wiping it too.
DO $$
DECLARE
    doomed text;
BEGIN
    SELECT string_agg(format('%I', tablename), ', ' ORDER BY tablename) INTO doomed
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename NOT IN ('goose_db_version', 'roles', 'permissions', 'role_permissions',
                            'downtime_reasons', 'users', 'user_tokens',
                            'mfa_recovery_codes', 'digest_preferences');
    EXECUTE 'TRUNCATE TABLE ' || doomed || ' RESTART IDENTITY';
END $$;

-- The people tables: keep the administrator and the automatic-close account.
CREATE TEMP TABLE keep_users ON COMMIT DROP AS
    SELECT id FROM users
    WHERE lower(email) = current_setting('wipe.admin')
       OR id = '00000000-0000-4000-8000-000000000001';

DELETE FROM user_tokens        WHERE user_id NOT IN (SELECT id FROM keep_users);
DELETE FROM mfa_recovery_codes WHERE user_id NOT IN (SELECT id FROM keep_users);
DELETE FROM digest_preferences WHERE user_id NOT IN (SELECT id FROM keep_users);
DELETE FROM users              WHERE id      NOT IN (SELECT id FROM keep_users);

\echo After:
SELECT (SELECT count(*) FROM users)   AS users,
       (SELECT count(*) FROM sites)   AS sites,
       (SELECT count(*) FROM registry_events) AS registry_entries,
       (SELECT count(*) FROM incidents) AS incidents,
       (SELECT count(*) FROM audit_log) AS audit_rows;
\echo Accounts left:
SELECT email, role_id FROM users ORDER BY email;

COMMIT;
