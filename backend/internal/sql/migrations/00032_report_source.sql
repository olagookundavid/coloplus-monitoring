-- +goose Up
-- Where a daily report's periods came from (decision 077): typed by hand, or
-- drafted from the uptime registry. Every report that exists today was typed.
ALTER TABLE daily_reports
    ADD COLUMN source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'registry'));

-- +goose Down
ALTER TABLE daily_reports DROP COLUMN source;
