-- +goose Up
-- The Uptime Registry (decision 076): the live record of whether each site is up
-- or down, whether its generator is running and whether the grid is on. Entries
-- are appended and never edited; a mistaken one is voided with a reason. The day
-- by day view, the downtime minutes and the fuel use are all worked out from
-- these rows, so nothing is stored twice.

INSERT INTO permissions (id, description) VALUES
    ('registry.read',    'See the uptime registry for sites in scope'),
    ('registry.record',  'Mark a site up or down and record generator and grid changes'),
    ('registry.approve', 'Approve late registry entries and void other people''s entries'),
    ('sites.configure',  'Set a site''s fuel rate, tank, fuel threshold and voltage range'),
    ('alerts.configure', 'Choose who receives each kind of site alert');

INSERT INTO role_permissions (role_id, permission_id) VALUES
    ('admin', 'registry.read'), ('admin', 'registry.record'), ('admin', 'sites.configure'), ('admin', 'alerts.configure'),
    ('supervisor', 'registry.read'), ('supervisor', 'registry.record'), ('supervisor', 'registry.approve'),
    ('supervisor', 'sites.configure'), ('supervisor', 'alerts.configure'),
    ('reporter', 'registry.read'), ('reporter', 'registry.record'),
    ('auditor', 'registry.read'),
    ('viewer', 'registry.read'), ('reviewer', 'registry.read');

-- Why a site went down: the component, then the fault. Each fault maps to an
-- incident category, so the incident opened by a DOWN entry is filed correctly.
CREATE TABLE downtime_reasons (
    code              TEXT PRIMARY KEY,
    component         TEXT    NOT NULL CHECK (component IN ('grid', 'generator', 'rectifier', 'other')),
    subgroup          TEXT    NOT NULL DEFAULT '',
    label             TEXT    NOT NULL,
    needs_note        BOOLEAN NOT NULL DEFAULT FALSE,
    incident_category TEXT    NOT NULL CHECK (incident_category IN (
        'grid_loss', 'building_supply_loss', 'generator_failure', 'low_fuel', 'battery_failure',
        'rectifier_fault', 'electrical_fault', 'access_restriction', 'other')),
    active            BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order        INT     NOT NULL DEFAULT 0
);

INSERT INTO downtime_reasons (code, component, subgroup, label, needs_note, incident_category, sort_order) VALUES
    ('grid_outage',          'grid',      '',           'Grid outage',                                  FALSE, 'grid_loss',          10),
    ('grid_gen_no_start',    'grid',      '',           'Grid outage and the generator failed to start', FALSE, 'generator_failure',  20),
    ('grid_gen_no_switch',   'grid',      '',           'Grid outage and the generator was not switched over', FALSE, 'grid_loss',    30),
    ('gen_no_start',         'generator', 'Mechanical', 'Generator failed to start',                    FALSE, 'generator_failure',  110),
    ('gen_out_of_fuel',      'generator', 'Mechanical', 'Generator ran out of fuel',                    FALSE, 'low_fuel',           120),
    ('gen_fuel_blockage',    'generator', 'Mechanical', 'Fuel blockage',                                FALSE, 'generator_failure',  130),
    ('gen_overheating',      'generator', 'Mechanical', 'Overheating',                                  FALSE, 'generator_failure',  140),
    ('gen_oil_coolant',      'generator', 'Mechanical', 'Oil or coolant problem',                       FALSE, 'generator_failure',  150),
    ('gen_engine_damage',    'generator', 'Mechanical', 'Belt or engine damage',                        FALSE, 'generator_failure',  160),
    ('gen_starter_battery',  'generator', 'Electrical', 'Starter battery',                              FALSE, 'battery_failure',    210),
    ('gen_alternator',       'generator', 'Electrical', 'Alternator',                                   FALSE, 'generator_failure',  220),
    ('gen_avr',              'generator', 'Electrical', 'Voltage regulator (AVR)',                      FALSE, 'generator_failure',  230),
    ('gen_control_panel',    'generator', 'Electrical', 'Control panel',                                FALSE, 'electrical_fault',   240),
    ('gen_ats',              'generator', 'Electrical', 'Changeover switch (ATS)',                      FALSE, 'electrical_fault',   250),
    ('rect_module',          'rectifier', '',           'Rectifier module fault',                       FALSE, 'rectifier_fault',    310),
    ('rect_tripped',         'rectifier', '',           'Rectifier tripped',                            FALSE, 'rectifier_fault',    320),
    ('rect_off_gen_running', 'rectifier', '',           'Rectifier off while the generator is running', FALSE, 'rectifier_fault',    330),
    ('cable_fault',          'other',     '',           'Cable or distribution fault',                  FALSE, 'electrical_fault',   410),
    ('planned_maintenance',  'other',     '',           'Planned maintenance',                          FALSE, 'other',              420),
    ('access_denied',        'other',     '',           'Access denied',                                FALSE, 'access_restriction', 430),
    ('theft_vandalism',      'other',     '',           'Theft or vandalism',                           FALSE, 'other',              440),
    ('other',                'other',     '',           'Other (describe it)',                          TRUE,  'other',              490),
    ('cause_unknown',        'other',     '',           'Cause unknown',                                TRUE,  'other',              500);

-- Per-site operating values. Kept beside the site, not on it, so supervisors can
-- set them without any right to edit the site record itself.
CREATE TABLE site_operations (
    site_id               UUID PRIMARY KEY REFERENCES sites (id),
    registry_started_on   DATE,
    fuel_threshold_litres NUMERIC(10,1) CHECK (fuel_threshold_litres IS NULL OR fuel_threshold_litres >= 0),
    voltage_min           NUMERIC(6,1)  CHECK (voltage_min IS NULL OR voltage_min > 0),
    voltage_max           NUMERIC(6,1)  CHECK (voltage_max IS NULL OR voltage_max > 0),
    updated_by            UUID REFERENCES users (id),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((voltage_min IS NULL) = (voltage_max IS NULL)),
    CHECK (voltage_min IS NULL OR voltage_min <= voltage_max)
);

-- Registry entries. state: active entries count; pending ones (entered more than
-- the backdating window late by someone who cannot approve their own) wait for a
-- supervisor and count for nothing until approved; rejected and voided never count.
CREATE TABLE registry_events (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    seq           BIGINT GENERATED ALWAYS AS IDENTITY,
    site_id       UUID        NOT NULL REFERENCES sites (id),
    track         TEXT        NOT NULL CHECK (track IN ('status', 'generator', 'grid')),
    value         TEXT        NOT NULL,
    occurred_at   TIMESTAMPTZ NOT NULL,
    entered_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    entered_by    UUID        NOT NULL REFERENCES users (id),
    reason_code   TEXT REFERENCES downtime_reasons (code),
    note          TEXT        NOT NULL DEFAULT '',
    state         TEXT        NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'pending', 'rejected', 'voided')),
    decided_by    UUID REFERENCES users (id),
    decided_at    TIMESTAMPTZ,
    decision_note TEXT        NOT NULL DEFAULT '',
    voided_by     UUID REFERENCES users (id),
    voided_at     TIMESTAMPTZ,
    void_reason   TEXT        NOT NULL DEFAULT '',
    incident_id   UUID REFERENCES incidents (id),
    maintenance_id UUID REFERENCES maintenance_windows (id),
    client_key    TEXT        NOT NULL DEFAULT '',
    CHECK ((track = 'status'    AND value IN ('up', 'down'))
        OR (track = 'generator' AND value IN ('running', 'stopped'))
        OR (track = 'grid'      AND value IN ('on', 'off'))),
    CHECK (track = 'status' AND value = 'down' OR reason_code IS NULL),
    CHECK ((state = 'voided') = (voided_at IS NOT NULL)),
    CHECK (state <> 'voided' OR void_reason <> ''),
    CHECK (decided_by IS NULL OR decided_by <> entered_by)
);

CREATE INDEX registry_events_site_idx    ON registry_events (site_id, track, occurred_at DESC, seq DESC) WHERE state = 'active';
CREATE INDEX registry_events_pending_idx ON registry_events (site_id) WHERE state = 'pending';
CREATE INDEX registry_events_incident_idx ON registry_events (incident_id) WHERE incident_id IS NOT NULL;
CREATE UNIQUE INDEX registry_events_client_key_key ON registry_events (entered_by, client_key) WHERE client_key <> '';

-- Append-only: no deletes, and only the decision, the void and the incident link
-- may be written after the fact. What was reported, and when, is never rewritten.
-- +goose StatementBegin
CREATE FUNCTION registry_events_guard() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'registry entries cannot be deleted';
    END IF;
    IF NEW.site_id <> OLD.site_id OR NEW.track <> OLD.track OR NEW.value <> OLD.value
       OR NEW.occurred_at <> OLD.occurred_at OR NEW.entered_at <> OLD.entered_at
       OR NEW.entered_by <> OLD.entered_by OR NEW.reason_code IS DISTINCT FROM OLD.reason_code
       OR NEW.note <> OLD.note OR NEW.client_key <> OLD.client_key THEN
        RAISE EXCEPTION 'a registry entry cannot be edited; void it and enter it again';
    END IF;
    IF OLD.state IN ('rejected', 'voided') THEN
        RAISE EXCEPTION 'a % registry entry cannot be changed', OLD.state;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
-- +goose StatementEnd

CREATE TRIGGER registry_events_guard
    BEFORE UPDATE OR DELETE ON registry_events
    FOR EACH ROW EXECUTE FUNCTION registry_events_guard();

-- Who is told about each kind of site alert, per site. A site with no row uses
-- the default for the kind (set in code).
CREATE TABLE site_alert_rules (
    site_id    UUID NOT NULL REFERENCES sites (id),
    kind       TEXT NOT NULL CHECK (kind IN ('site_down', 'site_up', 'fuel_low')),
    mode       TEXT NOT NULL CHECK (mode IN ('supervisors', 'supervisors_and_reporters', 'selected')),
    updated_by UUID REFERENCES users (id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (site_id, kind)
);

CREATE TABLE site_alert_rule_users (
    site_id UUID NOT NULL,
    kind    TEXT NOT NULL,
    user_id UUID NOT NULL REFERENCES users (id),
    PRIMARY KEY (site_id, kind, user_id),
    FOREIGN KEY (site_id, kind) REFERENCES site_alert_rules (site_id, kind) ON DELETE CASCADE
);

-- +goose Down
DROP TABLE site_alert_rule_users;
DROP TABLE site_alert_rules;
DROP TRIGGER registry_events_guard ON registry_events;
DROP FUNCTION registry_events_guard();
DROP TABLE registry_events;
DROP TABLE site_operations;
DROP TABLE downtime_reasons;
DELETE FROM role_permissions WHERE permission_id IN ('registry.read', 'registry.record', 'registry.approve', 'sites.configure', 'alerts.configure');
DELETE FROM permissions WHERE id IN ('registry.read', 'registry.record', 'registry.approve', 'sites.configure', 'alerts.configure');
