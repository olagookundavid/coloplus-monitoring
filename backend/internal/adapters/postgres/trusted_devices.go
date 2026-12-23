package postgres

import (
	"context"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
)

// TrustedDeviceRepository implements ports.TrustedDeviceRepository.
type TrustedDeviceRepository struct{ db *DB }

func NewTrustedDeviceRepository(db *DB) *TrustedDeviceRepository {
	return &TrustedDeviceRepository{db: db}
}

const trustedDeviceColumns = `id::text, user_id::text, label, created_at, last_used_at, expires_at, revoked_at`

func (r *TrustedDeviceRepository) Create(ctx context.Context, d domain.TrustedDevice, hash string) (domain.TrustedDevice, error) {
	q := r.db.q(ctx)
	// The person's row is locked first so two devices remembered at once cannot
	// both see room under the cap (the caller holds a transaction).
	if _, err := q.Exec(ctx, `SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, d.UserID); err != nil {
		return d, mapErr(err, "")
	}
	err := q.QueryRow(ctx,
		`INSERT INTO trusted_devices (user_id, token_hash, label, expires_at) VALUES ($1, $2, $3, $4)
		 RETURNING `+trustedDeviceColumns, d.UserID, hash, d.Label, d.ExpiresAt.UTC()).
		Scan(&d.ID, &d.UserID, &d.Label, &d.CreatedAt, &d.LastUsedAt, &d.ExpiresAt, &d.RevokedAt)
	if err != nil {
		return d, mapErr(err, "")
	}
	// Keep only the newest MaxTrustedDevices usable ones.
	_, err = q.Exec(ctx,
		`UPDATE trusted_devices SET revoked_at = now()
		 WHERE user_id = $1 AND revoked_at IS NULL AND id NOT IN (
		     SELECT id FROM trusted_devices WHERE user_id = $1 AND revoked_at IS NULL
		     ORDER BY created_at DESC LIMIT $2)`, d.UserID, domain.MaxTrustedDevices)
	return d, mapErr(err, "")
}

func (r *TrustedDeviceRepository) GetByHash(ctx context.Context, userID, hash string) (domain.TrustedDevice, error) {
	var d domain.TrustedDevice
	err := r.db.q(ctx).QueryRow(ctx,
		`SELECT `+trustedDeviceColumns+` FROM trusted_devices WHERE user_id = $1 AND token_hash = $2`, userID, hash).
		Scan(&d.ID, &d.UserID, &d.Label, &d.CreatedAt, &d.LastUsedAt, &d.ExpiresAt, &d.RevokedAt)
	return d, mapErr(err, "")
}

func (r *TrustedDeviceRepository) Touch(ctx context.Context, id string, at time.Time) error {
	_, err := r.db.q(ctx).Exec(ctx, `UPDATE trusted_devices SET last_used_at = $2 WHERE id = $1`, id, at.UTC())
	return mapErr(err, "")
}

func (r *TrustedDeviceRepository) ListUsable(ctx context.Context, userID string, now time.Time) ([]domain.TrustedDevice, []string, error) {
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT `+trustedDeviceColumns+`, token_hash FROM trusted_devices
		 WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > $2 ORDER BY created_at DESC`, userID, now.UTC())
	if err != nil {
		return nil, nil, mapErr(err, "")
	}
	defer rows.Close()
	var out []domain.TrustedDevice
	var hashes []string
	for rows.Next() {
		var d domain.TrustedDevice
		var h string
		if err := rows.Scan(&d.ID, &d.UserID, &d.Label, &d.CreatedAt, &d.LastUsedAt, &d.ExpiresAt, &d.RevokedAt, &h); err != nil {
			return nil, nil, mapErr(err, "")
		}
		out = append(out, d)
		hashes = append(hashes, h)
	}
	return out, hashes, mapErr(rows.Err(), "")
}

func (r *TrustedDeviceRepository) Revoke(ctx context.Context, userID, id string, at time.Time) error {
	tag, err := r.db.q(ctx).Exec(ctx,
		`UPDATE trusted_devices SET revoked_at = $3 WHERE id = $2 AND user_id = $1 AND revoked_at IS NULL`,
		userID, id, at.UTC())
	if err != nil {
		return mapErr(err, "")
	}
	if tag.RowsAffected() == 0 {
		return apperrors.ErrNotFound
	}
	return nil
}
