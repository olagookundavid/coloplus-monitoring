package postgres

import (
	"context"
	"fmt"
	"time"

	"coloplus-backend/internal/domain"

	"github.com/jackc/pgx/v5"
)

// CheckinRepository implements ports.CheckinRepository.
type CheckinRepository struct{ db *DB }

func NewCheckinRepository(db *DB) *CheckinRepository { return &CheckinRepository{db: db} }

const checkinColumns = `id::text, seq, site_id::text, covers_from, covers_to, entered_at, entered_by::text, note, clamped,
	state, coalesce(voided_by::text, ''), voided_at, void_reason, client_key`

func scanCheckin(row pgx.Row) (domain.Checkin, error) {
	var c domain.Checkin
	var state string
	err := row.Scan(&c.ID, &c.Seq, &c.SiteID, &c.CoversFrom, &c.CoversTo, &c.EnteredAt, &c.EnteredBy, &c.Note, &c.Clamped,
		&state, &c.VoidedBy, &c.VoidedAt, &c.VoidReason, &c.ClientKey)
	c.State = domain.EventState(state)
	return c, err
}

func scanCheckins(rows pgx.Rows) ([]domain.Checkin, error) {
	defer rows.Close()
	var out []domain.Checkin
	for rows.Next() {
		c, err := scanCheckin(rows)
		if err != nil {
			return nil, fmt.Errorf("scanning check-in: %w", err)
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (r *CheckinRepository) Insert(ctx context.Context, c domain.Checkin) (domain.Checkin, error) {
	out, err := scanCheckin(r.db.q(ctx).QueryRow(ctx,
		`INSERT INTO registry_checkins (site_id, covers_from, covers_to, entered_at, entered_by, note, clamped, client_key)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		 RETURNING `+checkinColumns,
		c.SiteID, c.CoversFrom.UTC(), c.CoversTo.UTC(), c.EnteredAt.UTC(), c.EnteredBy, c.Note, c.Clamped, c.ClientKey))
	return out, mapErr(err, "that check-in was already recorded")
}

func (r *CheckinRepository) FindByClientKey(ctx context.Context, userID, key string) (domain.Checkin, bool, error) {
	c, err := scanCheckin(r.db.q(ctx).QueryRow(ctx,
		`SELECT `+checkinColumns+` FROM registry_checkins WHERE entered_by = $1 AND client_key = $2 ORDER BY seq LIMIT 1`, userID, key))
	if err == pgx.ErrNoRows {
		return domain.Checkin{}, false, nil
	}
	return c, err == nil, mapErr(err, "")
}

func (r *CheckinRepository) Get(ctx context.Context, id string, forUpdate bool) (domain.Checkin, error) {
	q := `SELECT ` + checkinColumns + ` FROM registry_checkins WHERE id = $1`
	if forUpdate {
		q += ` FOR UPDATE`
	}
	c, err := scanCheckin(r.db.q(ctx).QueryRow(ctx, q, id))
	return c, mapErr(err, "")
}

func (r *CheckinRepository) LastEnds(ctx context.Context, siteIDs []string) (map[string]time.Time, error) {
	out := map[string]time.Time{}
	if len(siteIDs) == 0 {
		return out, nil
	}
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT site_id::text, max(covers_to) FROM registry_checkins
		  WHERE state = 'active' AND site_id = ANY($1::uuid[]) GROUP BY site_id`, siteIDs)
	if err != nil {
		return nil, mapErr(err, "")
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var t time.Time
		if err := rows.Scan(&id, &t); err != nil {
			return nil, fmt.Errorf("scanning last check-in: %w", err)
		}
		out[id] = t
	}
	return out, rows.Err()
}

func (r *CheckinRepository) Active(ctx context.Context, siteIDs []string, from, to time.Time) ([]domain.Checkin, error) {
	if len(siteIDs) == 0 {
		return nil, nil
	}
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT `+checkinColumns+` FROM registry_checkins
		  WHERE state = 'active' AND site_id = ANY($1::uuid[]) AND covers_to > $2 AND covers_from < $3
		  ORDER BY site_id, covers_from, seq`, siteIDs, from.UTC(), to.UTC())
	if err != nil {
		return nil, mapErr(err, "")
	}
	return scanCheckins(rows)
}

func (r *CheckinRepository) List(ctx context.Context, siteID string, from, to time.Time) ([]domain.Checkin, error) {
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT `+checkinColumns+` FROM registry_checkins
		  WHERE site_id = $1 AND covers_to > $2 AND covers_from < $3
		  ORDER BY covers_to DESC, seq DESC`, siteID, from.UTC(), to.UTC())
	if err != nil {
		return nil, mapErr(err, "")
	}
	return scanCheckins(rows)
}

func (r *CheckinRepository) Void(ctx context.Context, id, by, reason string, at time.Time) (bool, error) {
	tag, err := r.db.q(ctx).Exec(ctx,
		`UPDATE registry_checkins SET state = 'voided', voided_by = $2, voided_at = $3, void_reason = $4
		  WHERE id = $1 AND state = 'active'`, id, by, at.UTC(), reason)
	if err != nil {
		return false, mapErr(err, "")
	}
	return tag.RowsAffected() == 1, nil
}
