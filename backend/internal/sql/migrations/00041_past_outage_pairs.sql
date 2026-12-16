-- +goose Up
-- A past outage (DECISIONS 093) is one DOWN and one UP entered together. The UP
-- names its DOWN here, so the two are approved, rejected and voided together.
-- Set when the UP is written and never changed.
ALTER TABLE registry_events ADD COLUMN pair_id UUID REFERENCES registry_events (id);
CREATE INDEX registry_events_pair_idx ON registry_events (pair_id) WHERE pair_id IS NOT NULL;

-- +goose Down
DROP INDEX registry_events_pair_idx;
ALTER TABLE registry_events DROP COLUMN pair_id;
