-- +goose Up
-- A site's status can now also be "pending_confirmation" (DECISIONS 088): someone
-- saw a sign of an outage but the site is not yet confirmed DOWN. It is not an
-- outage (no incident, no downtime minutes) until it is confirmed with the real
-- cause, which adds a DOWN entry at the same moment. Widen the value check on
-- registry_events; nothing else about the table changes. The reason stays NULL
-- unless the value is DOWN (the existing check).
-- +goose StatementBegin
DO $$
DECLARE c text;
BEGIN
    FOR c IN
        SELECT conname FROM pg_constraint
         WHERE conrelid = 'registry_events'::regclass AND contype = 'c'
           AND pg_get_constraintdef(oid) LIKE '%running%' AND pg_get_constraintdef(oid) LIKE '%stopped%'
    LOOP
        EXECUTE format('ALTER TABLE registry_events DROP CONSTRAINT %I', c);
    END LOOP;
END
$$;
-- +goose StatementEnd

ALTER TABLE registry_events ADD CONSTRAINT registry_events_value_check CHECK (
       (track = 'status'    AND value IN ('up', 'down', 'pending_confirmation'))
    OR (track = 'generator' AND value IN ('running', 'stopped'))
    OR (track = 'grid'      AND value IN ('on', 'off')));

-- +goose Down
-- Forward-only: entries that read pending_confirmation would break the narrower check.
SELECT 1;
