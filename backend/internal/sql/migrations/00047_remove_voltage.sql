-- +goose Up
-- The simulated hourly voltage is retired (DECISIONS 104). The kW readings
-- (DECISIONS 101, 102) are the site's power figure now, and the sites that will
-- run on the portal start on them. The hourly table, each site's voltage range
-- and the wording that mentioned them go. The front end stopped reading them
-- before this ran.
DROP TABLE registry_voltage;

-- Dropping a column drops the checks that involve it.
ALTER TABLE site_operations
    DROP COLUMN voltage_min,
    DROP COLUMN voltage_max;

UPDATE permissions SET description = 'Set a site''s kW ranges, registry start date, fuel rate, tank and fuel threshold' WHERE id = 'sites.configure';
UPDATE permissions SET description = 'See generator, grid, power and fuel detail on the registry' WHERE id = 'registry.detail';

-- +goose Down
-- The structure comes back; the readings and ranges that were dropped do not.
ALTER TABLE site_operations
    ADD COLUMN voltage_min NUMERIC(6,1) CHECK (voltage_min IS NULL OR voltage_min > 0),
    ADD COLUMN voltage_max NUMERIC(6,1) CHECK (voltage_max IS NULL OR voltage_max > 0),
    ADD CHECK ((voltage_min IS NULL) = (voltage_max IS NULL)),
    ADD CHECK (voltage_min IS NULL OR voltage_min <= voltage_max);

CREATE TABLE registry_voltage (
    site_id      UUID          NOT NULL REFERENCES sites (id),
    hour_start   TIMESTAMPTZ   NOT NULL,
    volts        NUMERIC(6,1)  NOT NULL,
    range_min    NUMERIC(6,1)  NOT NULL,
    range_max    NUMERIC(6,1)  NOT NULL,
    generated_at TIMESTAMPTZ   NOT NULL DEFAULT now(),
    PRIMARY KEY (site_id, hour_start),
    CHECK (range_min <= range_max AND volts BETWEEN range_min AND range_max)
);

UPDATE permissions SET description = 'Set a site''s fuel rate, tank, fuel threshold and voltage range' WHERE id = 'sites.configure';
UPDATE permissions SET description = 'See generator, grid, voltage and fuel detail on the registry' WHERE id = 'registry.detail';
