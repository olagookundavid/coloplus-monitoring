-- +goose Up
-- How often a kW reading is made becomes a setting of the system with three
-- options: every 15 minutes, every hour or once a day (DECISIONS 102). Each
-- reading now keeps the interval it stands for and the minutes of it the site was
-- up (its energy is kW x up minutes / 60), so a change of the setting never
-- rewrites the past. The readings made so far were five minutes, all of it up.
-- Only additive: two columns, and the period check also allows 'day', the label
-- of a once-a-day reading.
ALTER TABLE registry_power_readings
    ADD COLUMN interval_minutes INTEGER NOT NULL DEFAULT 5,
    ADD COLUMN up_minutes       INTEGER NOT NULL DEFAULT 5;
ALTER TABLE registry_power_readings
    ALTER COLUMN interval_minutes DROP DEFAULT,
    ALTER COLUMN up_minutes DROP DEFAULT,
    ADD CONSTRAINT registry_power_readings_interval_check CHECK (interval_minutes IN (5, 15, 60, 1440)),
    ADD CONSTRAINT registry_power_readings_up_check CHECK (up_minutes BETWEEN 1 AND interval_minutes),
    DROP CONSTRAINT registry_power_readings_period_check,
    ADD CONSTRAINT registry_power_readings_period_check
        CHECK (period IN ('overnight', 'ramp_up', 'peak', 'traffic', 'cooldown', 'day'));

-- +goose Down
ALTER TABLE registry_power_readings
    DROP CONSTRAINT registry_power_readings_period_check,
    ADD CONSTRAINT registry_power_readings_period_check
        CHECK (period IN ('overnight', 'ramp_up', 'peak', 'traffic', 'cooldown')),
    DROP CONSTRAINT registry_power_readings_up_check,
    DROP CONSTRAINT registry_power_readings_interval_check,
    DROP COLUMN up_minutes,
    DROP COLUMN interval_minutes;
