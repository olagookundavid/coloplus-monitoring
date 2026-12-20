-- +goose Up
-- kW readings every five minutes (DECISIONS 101). A site owner sets a minimum and
-- maximum kW for each of the five standard operating periods; the system makes up
-- one reading every five minutes inside the period's range, and derives the amps
-- and the energy from it. These are generated, never metered: `source` says so,
-- and a metered reading can be told apart from them later. The old hourly voltage
-- table is left as it is, so history is kept.
CREATE TABLE site_power_ranges (
    site_id    UUID         NOT NULL REFERENCES sites (id),
    period     TEXT         NOT NULL CHECK (period IN ('overnight', 'ramp_up', 'peak', 'traffic', 'cooldown')),
    min_kw     NUMERIC(8,2) NOT NULL CHECK (min_kw >= 0),
    max_kw     NUMERIC(8,2) NOT NULL,
    updated_by UUID REFERENCES users (id),
    updated_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
    PRIMARY KEY (site_id, period),
    CHECK (min_kw <= max_kw)
);

-- One row per site and five-minute slot, so a slot can never be read twice.
-- The range and the amps divisor used are stored with the reading, so changing
-- either later never rewrites the past. kwh is kw x 5 / 60.
CREATE TABLE registry_power_readings (
    site_id      UUID          NOT NULL REFERENCES sites (id),
    reading_at   TIMESTAMPTZ   NOT NULL,
    period       TEXT          NOT NULL CHECK (period IN ('overnight', 'ramp_up', 'peak', 'traffic', 'cooldown')),
    kw           NUMERIC(8,2)  NOT NULL,
    amps         NUMERIC(10,2) NOT NULL,
    kwh          NUMERIC(12,6) NOT NULL,
    range_min    NUMERIC(8,2)  NOT NULL,
    range_max    NUMERIC(8,2)  NOT NULL,
    amps_divisor NUMERIC(8,2)  NOT NULL,
    source       TEXT          NOT NULL DEFAULT 'generated' CHECK (source IN ('generated', 'metered')),
    generated_at TIMESTAMPTZ   NOT NULL DEFAULT now(),
    PRIMARY KEY (site_id, reading_at),
    CHECK (kw BETWEEN range_min AND range_max)
);

-- +goose Down
DROP TABLE registry_power_readings;
DROP TABLE site_power_ranges;
