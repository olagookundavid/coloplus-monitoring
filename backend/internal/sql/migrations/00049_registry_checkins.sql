-- +goose Up
-- Check-ins (DECISIONS 106): a person attests that a site was up from the time it
-- was last tracked until now (or a time they give), without any change to report.
-- Time inside a check-in is verified; time nobody attested stays UP by default
-- (DECISIONS 085) but unverified. Any downtime inside the span is entered beside it
-- as an ordinary past outage (DECISIONS 093), so figures, incidents, MTTR and fuel
-- keep working from the registry's entries. Only additive: one table, one permission.
CREATE TABLE registry_checkins (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    seq         BIGINT GENERATED ALWAYS AS IDENTITY,
    site_id     UUID        NOT NULL REFERENCES sites (id),
    -- The span attested: from where the site was last tracked to the time given.
    covers_from TIMESTAMPTZ NOT NULL,
    covers_to   TIMESTAMPTZ NOT NULL,
    entered_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    entered_by  UUID        NOT NULL REFERENCES users (id),
    note        TEXT        NOT NULL DEFAULT '',
    -- True when the span was cut to the longest one a single check-in may attest.
    clamped     BOOLEAN     NOT NULL DEFAULT FALSE,
    state       TEXT        NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'voided')),
    voided_by   UUID REFERENCES users (id),
    voided_at   TIMESTAMPTZ,
    void_reason TEXT        NOT NULL DEFAULT '',
    client_key  TEXT        NOT NULL DEFAULT '',
    CHECK (covers_to > covers_from),
    CHECK ((state = 'voided') = (voided_at IS NOT NULL)),
    CHECK (state <> 'voided' OR void_reason <> '')
);

CREATE INDEX registry_checkins_site_idx ON registry_checkins (site_id, covers_to DESC) WHERE state = 'active';
CREATE INDEX registry_checkins_site_all_idx ON registry_checkins (site_id, covers_to DESC);
CREATE UNIQUE INDEX registry_checkins_client_key_key ON registry_checkins (entered_by, client_key) WHERE client_key <> '';

-- Append-only, like the entries: no deletes, and only the void may be written
-- after the fact. What was attested, by whom and when, is never rewritten.
-- +goose StatementBegin
CREATE FUNCTION registry_checkins_guard() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'check-ins cannot be deleted';
    END IF;
    IF NEW.site_id <> OLD.site_id OR NEW.covers_from <> OLD.covers_from OR NEW.covers_to <> OLD.covers_to
       OR NEW.entered_at <> OLD.entered_at OR NEW.entered_by <> OLD.entered_by OR NEW.note <> OLD.note
       OR NEW.clamped <> OLD.clamped OR NEW.client_key <> OLD.client_key THEN
        RAISE EXCEPTION 'a check-in cannot be edited; void it and enter it again';
    END IF;
    IF OLD.state = 'voided' THEN
        RAISE EXCEPTION 'a voided check-in cannot be changed';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
-- +goose StatementEnd

CREATE TRIGGER registry_checkins_guard
    BEFORE UPDATE OR DELETE ON registry_checkins
    FOR EACH ROW EXECUTE FUNCTION registry_checkins_guard();

-- Reporting compliance is Coloplus's own measure of how well a site is tracked
-- (DECISIONS 106). The customer never sees it. It goes to every role that approves
-- registry entries or planned maintenance, and to the administrator, but never to
-- a role that holds published.read (the customer's marker), whatever it was edited
-- to hold: the service refuses the customer anyway, and the data should agree.
INSERT INTO permissions (id, description) VALUES
    ('registry.compliance', 'See how well each site is tracked: verified time and reporting compliance (Coloplus staff only)');

INSERT INTO role_permissions (role_id, permission_id)
SELECT DISTINCT role_id, 'registry.compliance' FROM role_permissions
 WHERE permission_id IN ('registry.approve', 'maintenance.approve', 'roles.manage')
   AND role_id NOT IN (SELECT role_id FROM role_permissions WHERE permission_id = 'published.read')
ON CONFLICT DO NOTHING;

-- +goose Down
DELETE FROM role_permissions WHERE permission_id = 'registry.compliance';
DELETE FROM permissions WHERE id = 'registry.compliance';
DROP TRIGGER registry_checkins_guard ON registry_checkins;
DROP FUNCTION registry_checkins_guard();
DROP TABLE registry_checkins;
