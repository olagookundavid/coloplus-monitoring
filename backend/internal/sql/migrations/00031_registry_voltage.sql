-- +goose Up
-- Simulated hourly voltage (decision 079). There is no meter at the sites, so the
-- system makes up one reading for each hour a site was up, inside the range a
-- supervisor or administrator set for that site. The range used is stored with
-- the reading, so changing the range later never rewrites past hours, and every
-- screen shows the same figure for the same hour. These are never measurements.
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

-- +goose Down
DROP TABLE registry_voltage;
