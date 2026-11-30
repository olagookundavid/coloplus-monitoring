-- +goose Up
-- Disputes and tickets can be about what the customer sees in the registry: a
-- day, or one outage (decision 082). A day needs nothing new (a dispute already
-- carries a site and a period, and a ticket gets an about_date here). An outage
-- is the incident the registry opened for it, so both tables gain a pointer to
-- that incident. This is separate from tickets.incident_id, which Coloplus sets
-- and which the customer sees only once the incident is published.

ALTER TABLE disputes ADD COLUMN about_incident_id UUID REFERENCES incidents (id);
-- A dispute is about a report, or about an outage, never both.
ALTER TABLE disputes ADD CONSTRAINT disputes_report_or_outage CHECK (about_incident_id IS NULL OR report_id IS NULL);
-- One open dispute per outage; a retry or a double click lands on the first.
CREATE UNIQUE INDEX disputes_open_outage_key ON disputes (about_incident_id)
    WHERE about_incident_id IS NOT NULL AND status <> 'closed';

ALTER TABLE tickets ADD COLUMN about_date DATE;
ALTER TABLE tickets ADD COLUMN about_incident_id UUID REFERENCES incidents (id);
CREATE INDEX tickets_about_incident_idx ON tickets (about_incident_id) WHERE about_incident_id IS NOT NULL;

-- +goose Down
DROP INDEX tickets_about_incident_idx;
ALTER TABLE tickets DROP COLUMN about_incident_id;
ALTER TABLE tickets DROP COLUMN about_date;
DROP INDEX disputes_open_outage_key;
ALTER TABLE disputes DROP CONSTRAINT disputes_report_or_outage;
ALTER TABLE disputes DROP COLUMN about_incident_id;
