package postgres

import (
	"context"
	"fmt"
	"time"

	"coloplus-backend/internal/domain"
	"coloplus-backend/internal/ports"

	"github.com/jackc/pgx/v5"
)

// RegistryRepository implements ports.RegistryRepository.
type RegistryRepository struct{ db *DB }

func NewRegistryRepository(db *DB) *RegistryRepository { return &RegistryRepository{db: db} }

const registryColumns = `id::text, seq, site_id::text, track, value, occurred_at, entered_at, entered_by::text,
	coalesce(reason_code, ''), note, state, coalesce(decided_by::text, ''), decided_at, decision_note,
	coalesce(voided_by::text, ''), voided_at, void_reason, coalesce(incident_id::text, ''),
	coalesce(maintenance_id::text, ''), client_key, coalesce(pair_id::text, '')`

func scanRegistryEvent(row pgx.Row) (domain.RegistryEvent, error) {
	var e domain.RegistryEvent
	var track, state string
	err := row.Scan(&e.ID, &e.Seq, &e.SiteID, &track, &e.Value, &e.OccurredAt, &e.EnteredAt, &e.EnteredBy,
		&e.ReasonCode, &e.Note, &state, &e.DecidedBy, &e.DecidedAt, &e.DecisionNote,
		&e.VoidedBy, &e.VoidedAt, &e.VoidReason, &e.IncidentID, &e.MaintenanceID, &e.ClientKey, &e.PairID)
	e.Track = domain.RegistryTrack(track)
	e.State = domain.EventState(state)
	return e, err
}

func scanRegistryRows(rows pgx.Rows) ([]domain.RegistryEvent, error) {
	defer rows.Close()
	var out []domain.RegistryEvent
	for rows.Next() {
		e, err := scanRegistryEvent(rows)
		if err != nil {
			return nil, fmt.Errorf("scanning registry entry: %w", err)
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

func (r *RegistryRepository) LockSite(ctx context.Context, siteID string) error {
	var id string
	return mapErr(r.db.q(ctx).QueryRow(ctx, `SELECT id::text FROM sites WHERE id = $1 FOR UPDATE`, siteID).Scan(&id), "")
}

func (r *RegistryRepository) Insert(ctx context.Context, e domain.RegistryEvent) (domain.RegistryEvent, error) {
	out, err := scanRegistryEvent(r.db.q(ctx).QueryRow(ctx,
		`INSERT INTO registry_events (site_id, track, value, occurred_at, entered_at, entered_by, reason_code, note, state,
		                              decided_by, decided_at, maintenance_id, client_key, pair_id)
		 VALUES ($1, $2, $3, $4, $5, $6, NULLIF($7, ''), $8, $9, NULLIF($10, '')::uuid, $11, NULLIF($12, '')::uuid, $13,
		         NULLIF($14, '')::uuid)
		 RETURNING `+registryColumns,
		e.SiteID, string(e.Track), e.Value, e.OccurredAt.UTC(), e.EnteredAt.UTC(), e.EnteredBy, e.ReasonCode, e.Note,
		string(e.State), e.DecidedBy, e.DecidedAt, e.MaintenanceID, e.ClientKey, e.PairID))
	return out, mapErr(err, "that entry was already recorded")
}

func (r *RegistryRepository) FindByClientKey(ctx context.Context, userID, key string) (domain.RegistryEvent, bool, error) {
	e, err := scanRegistryEvent(r.db.q(ctx).QueryRow(ctx,
		`SELECT `+registryColumns+` FROM registry_events WHERE entered_by = $1 AND client_key = $2 ORDER BY seq LIMIT 1`, userID, key))
	if err == pgx.ErrNoRows {
		return domain.RegistryEvent{}, false, nil
	}
	return e, err == nil, mapErr(err, "")
}

func (r *RegistryRepository) GetEvent(ctx context.Context, id string, forUpdate bool) (domain.RegistryEvent, error) {
	q := `SELECT ` + registryColumns + ` FROM registry_events WHERE id = $1`
	if forUpdate {
		q += ` FOR UPDATE`
	}
	e, err := scanRegistryEvent(r.db.q(ctx).QueryRow(ctx, q, id))
	return e, mapErr(err, "")
}

// PairedEvent returns the other half of a past outage: the DOWN an UP names, or
// the UP that names a DOWN. Locked for update, since the two are decided together.
func (r *RegistryRepository) PairedEvent(ctx context.Context, e domain.RegistryEvent) (domain.RegistryEvent, bool, error) {
	out, err := scanRegistryEvent(r.db.q(ctx).QueryRow(ctx,
		`SELECT `+registryColumns+` FROM registry_events
		  WHERE ($2 <> '' AND id = NULLIF($2, '')::uuid) OR pair_id = $1
		  ORDER BY seq LIMIT 1 FOR UPDATE`, e.ID, e.PairID))
	if err == pgx.ErrNoRows {
		return domain.RegistryEvent{}, false, nil
	}
	return out, err == nil, mapErr(err, "")
}

func (r *RegistryRepository) ActiveEvents(ctx context.Context, siteIDs []string, since time.Time) ([]domain.RegistryEvent, error) {
	siteIDs = uuidsOnly(siteIDs)
	if len(siteIDs) == 0 {
		return nil, nil
	}
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT `+registryColumns+` FROM registry_events
		  WHERE site_id = ANY($1::uuid[]) AND state = 'active' AND occurred_at >= $2
		 UNION ALL
		 SELECT * FROM (
		   SELECT DISTINCT ON (site_id, track) `+registryColumns+` FROM registry_events
		    WHERE site_id = ANY($1::uuid[]) AND state = 'active' AND occurred_at < $2
		    ORDER BY site_id, track, occurred_at DESC, seq DESC) before`,
		siteIDs, since.UTC())
	if err != nil {
		return nil, fmt.Errorf("reading registry entries: %w", err)
	}
	return scanRegistryRows(rows)
}

func (r *RegistryRepository) SiteEvents(ctx context.Context, siteID string, from, to time.Time) ([]domain.RegistryEvent, error) {
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT `+registryColumns+` FROM registry_events
		  WHERE site_id = $1 AND occurred_at >= $2 AND occurred_at <= $3
		  ORDER BY occurred_at DESC, seq DESC`, siteID, from.UTC(), to.UTC())
	if err != nil {
		return nil, mapErr(err, "")
	}
	return scanRegistryRows(rows)
}

// AllEvents is SiteEvents for several sites at once, in any state, oldest
// first (reporting reads a whole period in order, unlike the change list
// SiteEvents backs).
func (r *RegistryRepository) AllEvents(ctx context.Context, siteIDs []string, from, to time.Time) ([]domain.RegistryEvent, error) {
	siteIDs = uuidsOnly(siteIDs)
	if len(siteIDs) == 0 {
		return nil, nil
	}
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT `+registryColumns+` FROM registry_events
		  WHERE site_id = ANY($1::uuid[]) AND occurred_at >= $2 AND occurred_at < $3
		  ORDER BY site_id, occurred_at, seq`, siteIDs, from.UTC(), to.UTC())
	if err != nil {
		return nil, fmt.Errorf("reading registry entries: %w", err)
	}
	return scanRegistryRows(rows)
}

func (r *RegistryRepository) PendingCounts(ctx context.Context, siteIDs []string) (map[string]int, error) {
	out := map[string]int{}
	siteIDs = uuidsOnly(siteIDs)
	if len(siteIDs) == 0 {
		return out, nil
	}
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT site_id::text, count(*) FROM registry_events
		  WHERE state = 'pending' AND site_id = ANY($1::uuid[]) GROUP BY site_id`, siteIDs)
	if err != nil {
		return nil, mapErr(err, "")
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var n int
		if err := rows.Scan(&id, &n); err != nil {
			return nil, err
		}
		out[id] = n
	}
	return out, rows.Err()
}

func (r *RegistryRepository) Decide(ctx context.Context, id string, to domain.EventState, by, note string, at time.Time) (bool, error) {
	tag, err := r.db.q(ctx).Exec(ctx,
		`UPDATE registry_events SET state = $2, decided_by = $3, decided_at = $4, decision_note = $5
		  WHERE id = $1 AND state = 'pending'`, id, string(to), by, at.UTC(), note)
	if err != nil {
		return false, mapErr(err, "")
	}
	return tag.RowsAffected() == 1, nil
}

func (r *RegistryRepository) Void(ctx context.Context, id, by, reason string, at time.Time) (bool, error) {
	tag, err := r.db.q(ctx).Exec(ctx,
		`UPDATE registry_events SET state = 'voided', voided_by = $2, voided_at = $3, void_reason = $4
		  WHERE id = $1 AND state = 'active'`, id, by, at.UTC(), reason)
	if err != nil {
		return false, mapErr(err, "")
	}
	return tag.RowsAffected() == 1, nil
}

func (r *RegistryRepository) SetIncident(ctx context.Context, id, incidentID string) error {
	_, err := r.db.q(ctx).Exec(ctx, `UPDATE registry_events SET incident_id = $2 WHERE id = $1`, id, incidentID)
	return mapErr(err, "")
}

func (r *RegistryRepository) Reasons(ctx context.Context, activeOnly bool) ([]domain.DowntimeReason, error) {
	q := `SELECT code, component, subgroup, label, needs_note, incident_category, active FROM downtime_reasons`
	if activeOnly {
		q += ` WHERE active`
	}
	rows, err := r.db.q(ctx).Query(ctx, q+` ORDER BY sort_order, code`)
	if err != nil {
		return nil, mapErr(err, "")
	}
	defer rows.Close()
	var out []domain.DowntimeReason
	for rows.Next() {
		var d domain.DowntimeReason
		var cat string
		if err := rows.Scan(&d.Code, &d.Component, &d.Subgroup, &d.Label, &d.NeedsNote, &cat, &d.Active); err != nil {
			return nil, err
		}
		d.IncidentCategory = domain.IncidentCategory(cat)
		out = append(out, d)
	}
	return out, rows.Err()
}

func (r *RegistryRepository) Reason(ctx context.Context, code string) (domain.DowntimeReason, error) {
	var d domain.DowntimeReason
	var cat string
	err := r.db.q(ctx).QueryRow(ctx,
		`SELECT code, component, subgroup, label, needs_note, incident_category, active FROM downtime_reasons WHERE code = $1`, code).
		Scan(&d.Code, &d.Component, &d.Subgroup, &d.Label, &d.NeedsNote, &cat, &d.Active)
	d.IncidentCategory = domain.IncidentCategory(cat)
	return d, mapErr(err, "")
}

func (r *RegistryRepository) Operations(ctx context.Context, siteIDs []string) (map[string]domain.SiteOperations, error) {
	out := map[string]domain.SiteOperations{}
	siteIDs = uuidsOnly(siteIDs)
	if len(siteIDs) == 0 {
		return out, nil
	}
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT site_id::text, registry_started_on, fuel_threshold_litres::float8, voltage_min::float8, voltage_max::float8
		   FROM site_operations WHERE site_id = ANY($1::uuid[])`, siteIDs)
	if err != nil {
		return nil, mapErr(err, "")
	}
	defer rows.Close()
	for rows.Next() {
		var o domain.SiteOperations
		if err := rows.Scan(&o.SiteID, &o.RegistryStartedOn, &o.FuelThresholdLitres, &o.VoltageMin, &o.VoltageMax); err != nil {
			return nil, err
		}
		out[o.SiteID] = o
	}
	return out, rows.Err()
}

func (r *RegistryRepository) SaveOperations(ctx context.Context, ops domain.SiteOperations, by string, at time.Time) error {
	_, err := r.db.q(ctx).Exec(ctx,
		`INSERT INTO site_operations (site_id, registry_started_on, fuel_threshold_litres, voltage_min, voltage_max, updated_by, updated_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7)
		 ON CONFLICT (site_id) DO UPDATE SET registry_started_on = EXCLUDED.registry_started_on,
		   fuel_threshold_litres = EXCLUDED.fuel_threshold_litres, voltage_min = EXCLUDED.voltage_min,
		   voltage_max = EXCLUDED.voltage_max, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
		ops.SiteID, ops.RegistryStartedOn, ops.FuelThresholdLitres, ops.VoltageMin, ops.VoltageMax, by, at.UTC())
	return mapErr(err, "")
}

func (r *RegistryRepository) SetFuelThreshold(ctx context.Context, siteID string, litres *float64, by string, at time.Time) error {
	_, err := r.db.q(ctx).Exec(ctx,
		`INSERT INTO site_operations (site_id, fuel_threshold_litres, updated_by, updated_at) VALUES ($1, $2, $3, $4)
		 ON CONFLICT (site_id) DO UPDATE SET fuel_threshold_litres = EXCLUDED.fuel_threshold_litres,
		   updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
		siteID, litres, by, at.UTC())
	return mapErr(err, "")
}

func (r *RegistryRepository) SetFuelRate(ctx context.Context, siteID string, lph, tankLitres *float64) error {
	_, err := r.db.q(ctx).Exec(ctx,
		`UPDATE sites SET consumption_lph = $2, tank_capacity_litres = $3, updated_at = now() WHERE id = $1`, siteID, lph, tankLitres)
	return mapErr(err, "")
}

func (r *RegistryRepository) StartRegistry(ctx context.Context, siteID string, day time.Time) error {
	_, err := r.db.q(ctx).Exec(ctx,
		`INSERT INTO site_operations (site_id, registry_started_on) VALUES ($1, $2)
		 ON CONFLICT (site_id) DO UPDATE SET registry_started_on = EXCLUDED.registry_started_on
		  WHERE site_operations.registry_started_on IS NULL`, siteID, day)
	return mapErr(err, "")
}

func (r *RegistryRepository) AlertRule(ctx context.Context, siteID string, kind domain.AlertKind) (domain.AlertRule, bool, error) {
	rule := domain.AlertRule{SiteID: siteID, Kind: kind}
	var mode string
	err := r.db.q(ctx).QueryRow(ctx, `SELECT mode FROM site_alert_rules WHERE site_id = $1 AND kind = $2`, siteID, string(kind)).Scan(&mode)
	if err == pgx.ErrNoRows {
		return rule, false, nil
	}
	if err != nil {
		return rule, false, mapErr(err, "")
	}
	rule.Mode = domain.AlertMode(mode)
	rows, err := r.db.q(ctx).Query(ctx, `SELECT user_id::text FROM site_alert_rule_users WHERE site_id = $1 AND kind = $2 ORDER BY user_id`, siteID, string(kind))
	if err != nil {
		return rule, false, mapErr(err, "")
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return rule, false, err
		}
		rule.UserIDs = append(rule.UserIDs, id)
	}
	if err := rows.Err(); err != nil {
		return rule, false, err
	}
	roleRows, err := r.db.q(ctx).Query(ctx, `SELECT role_id FROM site_alert_rule_roles WHERE site_id = $1 AND kind = $2 ORDER BY role_id`, siteID, string(kind))
	if err != nil {
		return rule, false, mapErr(err, "")
	}
	defer roleRows.Close()
	for roleRows.Next() {
		var id string
		if err := roleRows.Scan(&id); err != nil {
			return rule, false, err
		}
		rule.RoleIDs = append(rule.RoleIDs, id)
	}
	return rule, true, roleRows.Err()
}

func (r *RegistryRepository) SaveAlertRule(ctx context.Context, rule domain.AlertRule, by string, at time.Time) error {
	q := r.db.q(ctx)
	if _, err := q.Exec(ctx,
		`INSERT INTO site_alert_rules (site_id, kind, mode, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5)
		 ON CONFLICT (site_id, kind) DO UPDATE SET mode = EXCLUDED.mode, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
		rule.SiteID, string(rule.Kind), string(rule.Mode), by, at.UTC()); err != nil {
		return mapErr(err, "")
	}
	if _, err := q.Exec(ctx, `DELETE FROM site_alert_rule_users WHERE site_id = $1 AND kind = $2`, rule.SiteID, string(rule.Kind)); err != nil {
		return mapErr(err, "")
	}
	if _, err := q.Exec(ctx, `DELETE FROM site_alert_rule_roles WHERE site_id = $1 AND kind = $2`, rule.SiteID, string(rule.Kind)); err != nil {
		return mapErr(err, "")
	}
	if rule.Mode == domain.AlertRoles {
		for _, id := range rule.RoleIDs {
			if _, err := q.Exec(ctx,
				`INSERT INTO site_alert_rule_roles (site_id, kind, role_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
				rule.SiteID, string(rule.Kind), id); err != nil {
				return mapErr(err, "")
			}
		}
		return nil
	}
	if rule.Mode != domain.AlertSelected {
		return nil
	}
	for _, id := range rule.UserIDs {
		if _, err := q.Exec(ctx,
			`INSERT INTO site_alert_rule_users (site_id, kind, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
			rule.SiteID, string(rule.Kind), id); err != nil {
			return mapErr(err, "")
		}
	}
	return nil
}

func outageClauses(f ports.OutageFilter) (from, where string, args []any) {
	where = `WHERE i.started_at < $1 AND (i.restored_at IS NULL OR i.restored_at >= $2)
	          AND ($3::boolean OR i.site_id = ANY($4::uuid[])) AND ($5::text = '' OR st.region = $5)`
	switch f.Status {
	case "open":
		where += ` AND i.restored_at IS NULL`
	case "restored":
		where += ` AND i.restored_at IS NOT NULL`
	}
	from = `FROM incidents i JOIN sites st ON st.id = i.site_id JOIN LATERAL (
	           SELECT coalesce(reason_code, '') AS reason_code FROM registry_events
	            WHERE incident_id = i.id AND track = 'status' AND value = 'down' AND state = 'active'
	            ORDER BY seq LIMIT 1) e ON TRUE `
	return from, where, []any{f.To.UTC(), f.From.UTC(), f.AllSites, uuidsOnly(f.SiteIDs), f.Region}
}

func (r *RegistryRepository) Outages(ctx context.Context, f ports.OutageFilter) ([]ports.OutageRow, int, error) {
	from, where, args := outageClauses(f)
	var total int
	if err := r.db.q(ctx).QueryRow(ctx, `SELECT count(*) `+from+where, args...).Scan(&total); err != nil {
		return nil, 0, mapErr(err, "")
	}
	limit := f.Limit
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT i.id::text, i.number, i.site_id::text, i.category, i.severity, i.status, i.title, i.started_at, i.restored_at,
		        coalesce(i.owner_id::text, ''), e.reason_code `+from+where+` ORDER BY i.started_at DESC LIMIT $6 OFFSET $7`,
		append(args, limit, f.Offset)...)
	if err != nil {
		return nil, 0, mapErr(err, "")
	}
	defer rows.Close()
	var out []ports.OutageRow
	for rows.Next() {
		var o ports.OutageRow
		var cat, sev, status string
		if err := rows.Scan(&o.IncidentID, &o.Number, &o.SiteID, &cat, &sev, &status, &o.Title, &o.StartedAt, &o.RestoredAt, &o.OwnerID, &o.ReasonCode); err != nil {
			return nil, 0, err
		}
		o.Category, o.Severity, o.Status = domain.IncidentCategory(cat), domain.Severity(sev), domain.IncidentStatus(status)
		out = append(out, o)
	}
	return out, total, rows.Err()
}

func (r *RegistryRepository) OutageStats(ctx context.Context, f ports.OutageFilter) (ports.OutageStats, error) {
	f.Status = ""
	from, where, args := outageClauses(f)
	var s ports.OutageStats
	err := r.db.q(ctx).QueryRow(ctx,
		`SELECT count(*),
		        count(*) FILTER (WHERE i.restored_at >= $2 AND i.restored_at < $1),
		        coalesce(sum(extract(epoch FROM i.restored_at - i.started_at)) FILTER (WHERE i.restored_at >= $2 AND i.restored_at < $1), 0)::float8 `+
			from+where, args...).Scan(&s.Count, &s.Restored, &s.RestoredSeconds)
	return s, mapErr(err, "")
}

func (r *RegistryRepository) OutageByIncident(ctx context.Context, incidentID string) (ports.OutageRow, bool, error) {
	var o ports.OutageRow
	var cat, sev, status string
	err := r.db.q(ctx).QueryRow(ctx,
		`SELECT i.id::text, i.number, i.site_id::text, i.category, i.severity, i.status, i.title, i.started_at, i.restored_at,
		        coalesce(i.owner_id::text, ''), e.reason_code
		   FROM incidents i JOIN LATERAL (
		        SELECT coalesce(reason_code, '') AS reason_code FROM registry_events
		         WHERE incident_id = i.id AND track = 'status' AND value = 'down' AND state = 'active'
		         ORDER BY seq LIMIT 1) e ON TRUE
		  WHERE i.id = $1`, incidentID).
		Scan(&o.IncidentID, &o.Number, &o.SiteID, &cat, &sev, &status, &o.Title, &o.StartedAt, &o.RestoredAt, &o.OwnerID, &o.ReasonCode)
	if err == pgx.ErrNoRows {
		return ports.OutageRow{}, false, nil
	}
	if err != nil {
		return ports.OutageRow{}, false, mapErr(err, "")
	}
	o.Category, o.Severity, o.Status = domain.IncidentCategory(cat), domain.Severity(sev), domain.IncidentStatus(status)
	return o, true, nil
}

func (r *RegistryRepository) OpenIncidentFor(ctx context.Context, siteID string) (string, error) {
	var id string
	err := r.db.q(ctx).QueryRow(ctx,
		`SELECT i.id::text FROM registry_events e JOIN incidents i ON i.id = e.incident_id
		  WHERE e.site_id = $1 AND e.track = 'status' AND e.value = 'down' AND e.state = 'active' AND i.restored_at IS NULL
		  ORDER BY e.occurred_at DESC, e.seq DESC LIMIT 1`, siteID).Scan(&id)
	if err == pgx.ErrNoRows {
		return "", nil
	}
	return id, mapErr(err, "")
}

func (r *RegistryRepository) SaveVoltage(ctx context.Context, readings []domain.VoltageReading) (int, error) {
	saved := 0
	for _, v := range readings {
		tag, err := r.db.q(ctx).Exec(ctx,
			`INSERT INTO registry_voltage (site_id, hour_start, volts, range_min, range_max) VALUES ($1, $2, $3, $4, $5)
			 ON CONFLICT (site_id, hour_start) DO NOTHING`,
			v.SiteID, v.HourStart.UTC(), v.Volts, v.RangeMin, v.RangeMax)
		if err != nil {
			return saved, mapErr(err, "")
		}
		saved += int(tag.RowsAffected())
	}
	return saved, nil
}

func (r *RegistryRepository) Voltage(ctx context.Context, siteIDs []string, from, to time.Time) ([]domain.VoltageReading, error) {
	siteIDs = uuidsOnly(siteIDs)
	if len(siteIDs) == 0 {
		return nil, nil
	}
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT site_id::text, hour_start, volts::float8, range_min::float8, range_max::float8 FROM registry_voltage
		  WHERE site_id = ANY($1::uuid[]) AND hour_start >= $2 AND hour_start < $3 ORDER BY site_id, hour_start`,
		siteIDs, from.UTC(), to.UTC())
	if err != nil {
		return nil, mapErr(err, "")
	}
	defer rows.Close()
	var out []domain.VoltageReading
	for rows.Next() {
		var v domain.VoltageReading
		if err := rows.Scan(&v.SiteID, &v.HourStart, &v.Volts, &v.RangeMin, &v.RangeMax); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func (r *RegistryRepository) LatestVoltage(ctx context.Context, siteIDs []string) (map[string]domain.VoltageReading, error) {
	out := map[string]domain.VoltageReading{}
	siteIDs = uuidsOnly(siteIDs)
	if len(siteIDs) == 0 {
		return out, nil
	}
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT DISTINCT ON (site_id) site_id::text, hour_start, volts::float8, range_min::float8, range_max::float8
		   FROM registry_voltage WHERE site_id = ANY($1::uuid[]) ORDER BY site_id, hour_start DESC`, siteIDs)
	if err != nil {
		return nil, mapErr(err, "")
	}
	defer rows.Close()
	for rows.Next() {
		var v domain.VoltageReading
		if err := rows.Scan(&v.SiteID, &v.HourStart, &v.Volts, &v.RangeMin, &v.RangeMax); err != nil {
			return nil, err
		}
		out[v.SiteID] = v
	}
	return out, rows.Err()
}

func (r *RegistryRepository) PendingEvents(ctx context.Context, allSites bool, siteIDs []string, limit int) ([]domain.RegistryEvent, error) {
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT `+registryColumns+` FROM registry_events
		  WHERE state = 'pending' AND ($1::boolean OR site_id = ANY($2::uuid[]))
		  ORDER BY entered_at, seq LIMIT $3`, allSites, uuidsOnly(siteIDs), limit)
	if err != nil {
		return nil, mapErr(err, "")
	}
	return scanRegistryRows(rows)
}

func (r *RegistryRepository) SaveReason(ctx context.Context, d domain.DowntimeReason, create bool) error {
	if create {
		_, err := r.db.q(ctx).Exec(ctx,
			`INSERT INTO downtime_reasons (code, component, subgroup, label, needs_note, incident_category, active, sort_order)
			 VALUES ($1, $2, $3, $4, $5, $6, TRUE, (SELECT coalesce(max(sort_order), 0) + 10 FROM downtime_reasons WHERE component = $2))`,
			d.Code, d.Component, d.Subgroup, d.Label, d.NeedsNote, string(d.IncidentCategory))
		return mapErr(err, "a reason with that code already exists")
	}
	tag, err := r.db.q(ctx).Exec(ctx,
		`UPDATE downtime_reasons SET label = $2, needs_note = $3, active = $4 WHERE code = $1`, d.Code, d.Label, d.NeedsNote, d.Active)
	if err != nil {
		return mapErr(err, "")
	}
	if tag.RowsAffected() == 0 {
		return mapErr(pgx.ErrNoRows, "")
	}
	return nil
}

func (r *RegistryRepository) PowerRanges(ctx context.Context, siteIDs []string) (map[string][]domain.PowerBand, error) {
	out := map[string][]domain.PowerBand{}
	siteIDs = uuidsOnly(siteIDs)
	if len(siteIDs) == 0 {
		return out, nil
	}
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT site_id::text, period, min_kw::float8, max_kw::float8 FROM site_power_ranges
		  WHERE site_id = ANY($1::uuid[]) ORDER BY site_id, period`, siteIDs)
	if err != nil {
		return nil, mapErr(err, "")
	}
	defer rows.Close()
	for rows.Next() {
		var id, period string
		var b domain.PowerBand
		if err := rows.Scan(&id, &period, &b.MinKW, &b.MaxKW); err != nil {
			return nil, err
		}
		b.Period = domain.OperatingPeriod(period)
		out[id] = append(out[id], b)
	}
	return out, rows.Err()
}

func (r *RegistryRepository) SavePowerRanges(ctx context.Context, siteID string, bands []domain.PowerBand, by string, at time.Time) error {
	for _, b := range bands {
		if _, err := r.db.q(ctx).Exec(ctx,
			`INSERT INTO site_power_ranges (site_id, period, min_kw, max_kw, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5, $6)
			 ON CONFLICT (site_id, period) DO UPDATE SET min_kw = EXCLUDED.min_kw, max_kw = EXCLUDED.max_kw,
			   updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
			siteID, string(b.Period), b.MinKW, b.MaxKW, by, at.UTC()); err != nil {
			return mapErr(err, "")
		}
	}
	return nil
}

// SavePower writes every reading in one statement. The primary key (site, slot)
// is what stops a slot being read twice.
func (r *RegistryRepository) SavePower(ctx context.Context, readings []domain.PowerReading) (int, error) {
	if len(readings) == 0 {
		return 0, nil
	}
	n := len(readings)
	ids, ats, periods := make([]string, n), make([]time.Time, n), make([]string, n)
	kw, amps, kwh := make([]float64, n), make([]float64, n), make([]float64, n)
	lo, hi, div, src := make([]float64, n), make([]float64, n), make([]float64, n), make([]string, n)
	every, up := make([]int32, n), make([]int32, n)
	for i, p := range readings {
		every[i], up[i] = int32(p.Interval/time.Minute), int32(p.UpMinutes)
		ids[i], ats[i], periods[i] = p.SiteID, p.At.UTC(), string(p.Period)
		kw[i], amps[i], kwh[i] = p.KW, p.Amps, p.KWh
		lo[i], hi[i], div[i], src[i] = p.RangeMin, p.RangeMax, p.AmpsDivisor, p.Source
	}
	tag, err := r.db.q(ctx).Exec(ctx,
		`INSERT INTO registry_power_readings (site_id, reading_at, period, kw, amps, kwh, range_min, range_max, amps_divisor, source, interval_minutes, up_minutes)
		 SELECT * FROM unnest($1::uuid[], $2::timestamptz[], $3::text[], $4::numeric[], $5::numeric[], $6::numeric[],
		                      $7::numeric[], $8::numeric[], $9::numeric[], $10::text[], $11::int[], $12::int[])
		 ON CONFLICT (site_id, reading_at) DO NOTHING`,
		ids, ats, periods, kw, amps, kwh, lo, hi, div, src, every, up)
	if err != nil {
		return 0, mapErr(err, "")
	}
	return int(tag.RowsAffected()), nil
}

const powerCols = `site_id::text, reading_at, period, kw::float8, amps::float8, kwh::float8, range_min::float8, range_max::float8, amps_divisor::float8, source, interval_minutes, up_minutes`

func scanPower(rows pgx.Rows) (domain.PowerReading, error) {
	var p domain.PowerReading
	var period string
	var every, up int32
	err := rows.Scan(&p.SiteID, &p.At, &period, &p.KW, &p.Amps, &p.KWh, &p.RangeMin, &p.RangeMax, &p.AmpsDivisor, &p.Source, &every, &up)
	p.Period = domain.OperatingPeriod(period)
	p.Interval, p.UpMinutes = time.Duration(every)*time.Minute, int(up)
	return p, err
}

func (r *RegistryRepository) PowerReadings(ctx context.Context, siteID string, from, to time.Time) ([]domain.PowerReading, error) {
	if len(uuidsOnly([]string{siteID})) == 0 {
		return nil, nil
	}
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT `+powerCols+` FROM registry_power_readings
		  WHERE site_id = $1 AND reading_at >= $2 AND reading_at < $3 ORDER BY reading_at`, siteID, from.UTC(), to.UTC())
	if err != nil {
		return nil, mapErr(err, "")
	}
	defer rows.Close()
	var out []domain.PowerReading
	for rows.Next() {
		p, err := scanPower(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (r *RegistryRepository) LatestPower(ctx context.Context, siteIDs []string) (map[string]domain.PowerReading, error) {
	out := map[string]domain.PowerReading{}
	siteIDs = uuidsOnly(siteIDs)
	if len(siteIDs) == 0 {
		return out, nil
	}
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT DISTINCT ON (site_id) `+powerCols+` FROM registry_power_readings
		  WHERE site_id = ANY($1::uuid[]) ORDER BY site_id, reading_at DESC`, siteIDs)
	if err != nil {
		return nil, mapErr(err, "")
	}
	defer rows.Close()
	for rows.Next() {
		p, err := scanPower(rows)
		if err != nil {
			return nil, err
		}
		out[p.SiteID] = p
	}
	return out, rows.Err()
}
