package postgres

import (
	"context"
	"fmt"
	"strings"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
	"coloplus-backend/internal/ports"

	"github.com/jackc/pgx/v5"
)

// ReportRepository implements ports.ReportRepository.
type ReportRepository struct{ db *DB }

func NewReportRepository(db *DB) *ReportRepository { return &ReportRepository{db: db} }

const reportColumns = `id::text, site_id::text, report_date, revision, status, author_id::text, notes,
	submitted_at, reviewed_at, COALESCE(reviewer_id::text, ''), review_comment,
	COALESCE(supersedes_id::text, ''), correction_reason, row_version, created_at, updated_at, generator_hours, late_reason, outage_reason, source`

func scanReport(row pgx.Row) (domain.DailyReport, error) {
	var r domain.DailyReport
	var status, source string
	err := row.Scan(&r.ID, &r.SiteID, &r.Date, &r.Revision, &status, &r.AuthorID, &r.Notes,
		&r.SubmittedAt, &r.ReviewedAt, &r.ReviewerID, &r.ReviewComment,
		&r.SupersedesID, &r.CorrectionReason, &r.RowVersion, &r.CreatedAt, &r.UpdatedAt, &r.GeneratorHours, &r.LateReason, &r.OutageReason, &source)
	r.Status = domain.ReportStatus(status)
	r.Source = domain.ReportSource(source)
	return r, err
}

func sourceOrManual(s domain.ReportSource) domain.ReportSource {
	if s == "" {
		return domain.SourceManual
	}
	return s
}

// AnyForDay returns the latest revision for a site and day in any state except
// superseded, with its intervals, when there is one.
func (r *ReportRepository) AnyForDay(ctx context.Context, siteID string, date time.Time) (domain.DailyReport, bool, error) {
	rep, err := scanReport(r.db.q(ctx).QueryRow(ctx,
		`SELECT `+reportColumns+` FROM daily_reports
		  WHERE site_id = $1 AND report_date = $2 AND status <> 'superseded'
		  ORDER BY revision DESC LIMIT 1`, siteID, date))
	if err == pgx.ErrNoRows {
		return domain.DailyReport{}, false, nil
	}
	if err != nil {
		return domain.DailyReport{}, false, mapErr(err, "")
	}
	byReport, err := r.loadIntervals(ctx, []string{rep.ID})
	if err != nil {
		return domain.DailyReport{}, false, err
	}
	rep.Intervals = byReport[rep.ID]
	return rep, true, nil
}

const staleMsg = "someone else changed this report while you were editing; reload it and try again"

func (r *ReportRepository) Create(ctx context.Context, rep domain.DailyReport) (domain.DailyReport, error) {
	row := r.db.q(ctx).QueryRow(ctx,
		`INSERT INTO daily_reports (site_id, report_date, revision, status, author_id, notes, supersedes_id, correction_reason, generator_hours, outage_reason, source)
		 VALUES ($1, $2, $3, $4, $5, $6, NULLIF($7, '')::uuid, $8, $9, $10, $11) RETURNING `+reportColumns,
		rep.SiteID, rep.Date, rep.Revision, string(rep.Status), rep.AuthorID, rep.Notes, rep.SupersedesID, rep.CorrectionReason, rep.GeneratorHours, rep.OutageReason,
		string(sourceOrManual(rep.Source)))
	created, err := scanReport(row)
	if err != nil {
		return domain.DailyReport{}, mapErr(err, "a report for this site and day is already in progress or approved")
	}
	if err := r.insertIntervals(ctx, created.ID, rep.Intervals); err != nil {
		return domain.DailyReport{}, err
	}
	return r.GetByID(ctx, created.ID, false)
}

func (r *ReportRepository) insertIntervals(ctx context.Context, reportID string, ivs []domain.PowerInterval) error {
	if len(ivs) == 0 {
		return nil
	}
	var sb strings.Builder
	args := make([]any, 0, len(ivs)*5+1)
	args = append(args, reportID)
	sb.WriteString(`INSERT INTO power_intervals (report_id, start_at, end_at, state, source, basis) VALUES `)
	for i, iv := range ivs {
		if i > 0 {
			sb.WriteString(", ")
		}
		n := len(args)
		fmt.Fprintf(&sb, "($1, $%d, $%d, $%d, $%d, $%d)", n+1, n+2, n+3, n+4, n+5)
		args = append(args, iv.Start.UTC(), iv.End.UTC(), string(iv.State), string(iv.Source), string(iv.Basis))
	}
	if _, err := r.db.q(ctx).Exec(ctx, sb.String(), args...); err != nil {
		return mapErr(err, "")
	}
	return nil
}

func (r *ReportRepository) GetByID(ctx context.Context, id string, forUpdate bool) (domain.DailyReport, error) {
	q := `SELECT ` + reportColumns + ` FROM daily_reports WHERE id = $1`
	if forUpdate {
		q += ` FOR UPDATE`
	}
	rep, err := scanReport(r.db.q(ctx).QueryRow(ctx, q, id))
	if err != nil {
		return domain.DailyReport{}, mapErr(err, "")
	}
	byReport, err := r.loadIntervals(ctx, []string{rep.ID})
	if err != nil {
		return domain.DailyReport{}, err
	}
	rep.Intervals = byReport[rep.ID]
	return rep, nil
}

func (r *ReportRepository) loadIntervals(ctx context.Context, reportIDs []string) (map[string][]domain.PowerInterval, error) {
	out := make(map[string][]domain.PowerInterval, len(reportIDs))
	if len(reportIDs) == 0 {
		return out, nil
	}
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT id::text, report_id::text, start_at, end_at, state, source, basis
		 FROM power_intervals WHERE report_id = ANY($1::uuid[]) ORDER BY start_at, end_at`, reportIDs)
	if err != nil {
		return nil, mapErr(err, "")
	}
	defer rows.Close()

	for rows.Next() {
		var iv domain.PowerInterval
		var reportID, state, source, basis string
		if err := rows.Scan(&iv.ID, &reportID, &iv.Start, &iv.End, &state, &source, &basis); err != nil {
			return nil, fmt.Errorf("scanning interval: %w", err)
		}
		iv.State, iv.Source, iv.Basis = domain.IntervalState(state), domain.PowerSource(source), domain.Basis(basis)
		out[reportID] = append(out[reportID], iv)
	}
	return out, rows.Err()
}

func (r *ReportRepository) attachIntervals(ctx context.Context, reps []domain.DailyReport) error {
	ids := make([]string, len(reps))
	for i, rep := range reps {
		ids[i] = rep.ID
	}
	byReport, err := r.loadIntervals(ctx, ids)
	if err != nil {
		return err
	}
	for i := range reps {
		reps[i].Intervals = byReport[reps[i].ID]
	}
	return nil
}

func (r *ReportRepository) SaveDraft(ctx context.Context, rep domain.DailyReport, rowVersion int) (domain.DailyReport, error) {
	q := r.db.q(ctx)
	tag, err := q.Exec(ctx,
		`UPDATE daily_reports
		 SET notes = $2, generator_hours = $4, outage_reason = $5, status = 'draft', row_version = row_version + 1, updated_at = now()
		 WHERE id = $1 AND row_version = $3 AND status IN ('draft', 'rejected')`,
		rep.ID, rep.Notes, rowVersion, rep.GeneratorHours, rep.OutageReason)
	if err != nil {
		return domain.DailyReport{}, mapErr(err, "")
	}
	if tag.RowsAffected() == 0 {
		return domain.DailyReport{}, fmt.Errorf("%w: %s", apperrors.ErrConflict, staleMsg)
	}
	if _, err := q.Exec(ctx, `DELETE FROM power_intervals WHERE report_id = $1`, rep.ID); err != nil {
		return domain.DailyReport{}, mapErr(err, "")
	}
	if err := r.insertIntervals(ctx, rep.ID, rep.Intervals); err != nil {
		return domain.DailyReport{}, err
	}
	return r.GetByID(ctx, rep.ID, false)
}

func (r *ReportRepository) MarkSubmitted(ctx context.Context, id string, at time.Time, lateReason string) error {
	tag, err := r.db.q(ctx).Exec(ctx,
		`UPDATE daily_reports SET status = 'submitted', submitted_at = $2, late_reason = $3, row_version = row_version + 1, updated_at = now()
		 WHERE id = $1 AND status IN ('draft', 'rejected')`, id, at, lateReason)
	if err != nil {
		return mapErr(err, "")
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("%w: %s", apperrors.ErrConflict, staleMsg)
	}
	return nil
}

func (r *ReportRepository) MarkReviewed(ctx context.Context, id string, status domain.ReportStatus, reviewerID, comment string, at time.Time) error {
	tag, err := r.db.q(ctx).Exec(ctx,
		`UPDATE daily_reports
		 SET status = $2, reviewer_id = $3, review_comment = $4, reviewed_at = $5, row_version = row_version + 1, updated_at = now()
		 WHERE id = $1 AND status = 'submitted'`, id, string(status), reviewerID, comment, at)
	if err != nil {
		return mapErr(err, "another report for this site and day is already approved")
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("%w: %s", apperrors.ErrConflict, staleMsg)
	}
	return nil
}

func (r *ReportRepository) MarkSuperseded(ctx context.Context, id string) error {
	tag, err := r.db.q(ctx).Exec(ctx,
		`UPDATE daily_reports SET status = 'superseded', updated_at = now() WHERE id = $1 AND status = 'approved'`, id)
	if err != nil {
		return mapErr(err, "")
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("%w: the report being corrected is no longer the approved one", apperrors.ErrConflict)
	}
	return nil
}

// CloseAutomatically approves an in-progress report with no reviewer: the
// report is the system's own close of a registry day. The guard trigger lets a
// draft become approved; from then on it can only be superseded.
func (r *ReportRepository) CloseAutomatically(ctx context.Context, id string, at time.Time, comment string, refresh *domain.DailyReport) error {
	q := r.db.q(ctx)
	if refresh != nil {
		tag, err := q.Exec(ctx,
			`UPDATE daily_reports SET notes = $2, generator_hours = $3, outage_reason = $4
			 WHERE id = $1 AND status IN ('draft', 'submitted', 'rejected')`,
			id, refresh.Notes, refresh.GeneratorHours, refresh.OutageReason)
		if err != nil {
			return mapErr(err, "")
		}
		if tag.RowsAffected() == 0 {
			return fmt.Errorf("%w: %s", apperrors.ErrConflict, staleMsg)
		}
		if _, err := q.Exec(ctx, `DELETE FROM power_intervals WHERE report_id = $1`, id); err != nil {
			return mapErr(err, "")
		}
		if err := r.insertIntervals(ctx, id, refresh.Intervals); err != nil {
			return err
		}
	}
	tag, err := q.Exec(ctx,
		`UPDATE daily_reports
		 SET status = 'approved', submitted_at = COALESCE(submitted_at, $2), reviewed_at = $2, reviewer_id = NULL,
		     review_comment = $3, row_version = row_version + 1, updated_at = now()
		 WHERE id = $1 AND status IN ('draft', 'submitted', 'rejected')`, id, at, comment)
	if err != nil {
		return mapErr(err, "another report for this site and day is already approved")
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("%w: %s", apperrors.ErrConflict, staleMsg)
	}
	return nil
}

func (r *ReportRepository) OpenRegistryReports(ctx context.Context, before time.Time) ([]domain.DailyReport, error) {
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT `+reportColumns+` FROM daily_reports
		 WHERE source = 'registry' AND status IN ('draft', 'submitted', 'rejected') AND report_date < $1
		 ORDER BY report_date, site_id`, before)
	if err != nil {
		return nil, mapErr(err, "")
	}
	defer rows.Close()
	var out []domain.DailyReport
	for rows.Next() {
		rep, err := scanReport(rows)
		if err != nil {
			return nil, fmt.Errorf("scanning report: %w", err)
		}
		out = append(out, rep)
	}
	return out, rows.Err()
}

func (r *ReportRepository) FindApproved(ctx context.Context, siteID string, date time.Time) (domain.DailyReport, error) {
	rep, err := scanReport(r.db.q(ctx).QueryRow(ctx,
		`SELECT `+reportColumns+` FROM daily_reports WHERE site_id = $1 AND report_date = $2 AND status = 'approved'`, siteID, date))
	return rep, mapErr(err, "")
}

func (r *ReportRepository) NextRevision(ctx context.Context, siteID string, date time.Time) (int, error) {
	var n int
	err := r.db.q(ctx).QueryRow(ctx,
		`SELECT COALESCE(MAX(revision), 0) + 1 FROM daily_reports WHERE site_id = $1 AND report_date = $2`, siteID, date).Scan(&n)
	return n, mapErr(err, "")
}

func (r *ReportRepository) List(ctx context.Context, f ports.ReportFilter) ([]domain.DailyReport, int, error) {
	var where []string
	var args []any
	add := func(clause string, v any) {
		args = append(args, v)
		where = append(where, strings.ReplaceAll(clause, "?", fmt.Sprintf("$%d", len(args))))
	}
	if !f.AllSites {
		add("site_id = ANY(?::uuid[])", nonNil(f.SiteIDs))
	}
	if f.SiteID != "" {
		add("site_id = ?::uuid", f.SiteID)
	}
	if f.AuthorID != "" {
		add("author_id = ?::uuid", f.AuthorID)
	}
	if f.From != nil {
		add("report_date >= ?", *f.From)
	}
	if f.To != nil {
		add("report_date <= ?", *f.To)
	}
	if len(f.Statuses) > 0 {
		statuses := make([]string, len(f.Statuses))
		for i, s := range f.Statuses {
			statuses[i] = string(s)
		}
		add("status = ANY(?::text[])", statuses)
	}
	if f.Source != "" {
		add("source = ?", string(f.Source))
	}
	clause := ""
	if len(where) > 0 {
		clause = " WHERE " + strings.Join(where, " AND ")
	}

	q := r.db.q(ctx)
	var total int
	if err := q.QueryRow(ctx, `SELECT count(*) FROM daily_reports`+clause, args...).Scan(&total); err != nil {
		return nil, 0, mapErr(err, "")
	}
	args = append(args, f.Limit, f.Offset)
	rows, err := q.Query(ctx,
		`SELECT `+reportColumns+` FROM daily_reports`+clause+
			fmt.Sprintf(` ORDER BY report_date DESC, revision DESC LIMIT $%d OFFSET $%d`, len(args)-1, len(args)), args...)
	if err != nil {
		return nil, 0, mapErr(err, "")
	}
	defer rows.Close()

	reports := []domain.DailyReport{}
	for rows.Next() {
		rep, err := scanReport(rows)
		if err != nil {
			return nil, 0, fmt.Errorf("scanning report: %w", err)
		}
		reports = append(reports, rep)
	}
	return reports, total, rows.Err()
}

func (r *ReportRepository) collect(ctx context.Context, rows pgx.Rows) ([]domain.DailyReport, error) {
	defer rows.Close()
	var reps []domain.DailyReport
	for rows.Next() {
		rep, err := scanReport(rows)
		if err != nil {
			return nil, fmt.Errorf("scanning report: %w", err)
		}
		reps = append(reps, rep)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	return reps, r.attachIntervals(ctx, reps)
}

func (r *ReportRepository) ApprovedOnDate(ctx context.Context, siteIDs []string, date time.Time) ([]domain.DailyReport, error) {
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT `+reportColumns+` FROM daily_reports
		 WHERE site_id = ANY($1::uuid[]) AND report_date = $2 AND status = 'approved'`, nonNil(siteIDs), date)
	if err != nil {
		return nil, mapErr(err, "")
	}
	return r.collect(ctx, rows)
}

func (r *ReportRepository) ApprovedBetween(ctx context.Context, siteID string, from, to time.Time) ([]domain.DailyReport, error) {
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT `+reportColumns+` FROM daily_reports
		 WHERE site_id = $1 AND report_date BETWEEN $2 AND $3 AND status = 'approved'
		 ORDER BY report_date DESC`, siteID, from, to)
	if err != nil {
		return nil, mapErr(err, "")
	}
	return r.collect(ctx, rows)
}

func (r *ReportRepository) ApprovedInRange(ctx context.Context, siteIDs []string, from, to time.Time) ([]domain.DailyReport, error) {
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT `+reportColumns+` FROM daily_reports
		 WHERE site_id = ANY($1::uuid[]) AND report_date BETWEEN $2 AND $3 AND status = 'approved'
		 ORDER BY site_id, report_date`, nonNil(siteIDs), from, to)
	if err != nil {
		return nil, mapErr(err, "")
	}
	return r.collect(ctx, rows)
}

func (r *ReportRepository) LatestApproved(ctx context.Context, siteIDs []string) (map[string]domain.DailyReport, error) {
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT DISTINCT ON (site_id) `+reportColumns+` FROM daily_reports
		 WHERE site_id = ANY($1::uuid[]) AND status = 'approved'
		 ORDER BY site_id, report_date DESC`, nonNil(siteIDs))
	if err != nil {
		return nil, mapErr(err, "")
	}
	reps, err := r.collect(ctx, rows)
	if err != nil {
		return nil, err
	}
	out := make(map[string]domain.DailyReport, len(reps))
	for _, rep := range reps {
		out[rep.SiteID] = rep
	}
	return out, nil
}

// StatusForSitesOnDates returns, for each site and date, the report that
// best represents that day's live status. An in-progress report (draft,
// submitted or rejected) is preferred over an approved one, since it is the
// most recent thing the reporter actually did; DISTINCT ON picks the first
// row per (site_id, report_date) in ORDER BY, so in-progress sorts first.
// Intervals are not attached -- this is for status display, not detail.
func (r *ReportRepository) StatusForSitesOnDates(ctx context.Context, siteIDs []string, dates []time.Time) (map[string]domain.DailyReport, error) {
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT DISTINCT ON (site_id, report_date) `+reportColumns+`
		 FROM daily_reports
		 WHERE site_id = ANY($1::uuid[]) AND report_date = ANY($2::date[])
		   AND status IN ('draft', 'submitted', 'rejected', 'approved')
		 ORDER BY site_id, report_date, (status = 'approved')::int, revision DESC`,
		nonNil(siteIDs), dates)
	if err != nil {
		return nil, mapErr(err, "")
	}
	defer rows.Close()

	out := make(map[string]domain.DailyReport)
	for rows.Next() {
		rep, err := scanReport(rows)
		if err != nil {
			return nil, fmt.Errorf("scanning report: %w", err)
		}
		out[ports.DayKey(rep.SiteID, rep.Date)] = rep
	}
	return out, rows.Err()
}

// OutageDayCount counts the distinct site/day pairs in from..to (inclusive)
// whose current submitted or approved report carries at least one outage
// interval. EXISTS, not a join, so a report with several outage intervals is
// never counted more than once.
func (r *ReportRepository) OutageDayCount(ctx context.Context, siteIDs []string, from, to time.Time) (int, error) {
	var n int
	err := r.db.q(ctx).QueryRow(ctx,
		`SELECT COUNT(*) FROM daily_reports dr
		 WHERE dr.site_id = ANY($1::uuid[]) AND dr.report_date BETWEEN $2 AND $3
		   AND dr.status IN ('submitted', 'approved')
		   AND EXISTS (SELECT 1 FROM power_intervals pi WHERE pi.report_id = dr.id AND pi.state = 'outage')`,
		nonNil(siteIDs), from, to).Scan(&n)
	return n, mapErr(err, "")
}

func (r *ReportRepository) GeneratorHoursByDay(ctx context.Context, siteIDs []string, from, to time.Time) (map[string]map[string]float64, error) {
	out := map[string]map[string]float64{}
	if len(siteIDs) == 0 {
		return out, nil
	}
	rows, err := r.db.q(ctx).Query(ctx,
		`SELECT r.site_id::text, r.report_date,
		        COALESCE(r.generator_hours::float8,
		                 (SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (pi.end_at - pi.start_at)) / 3600.0), 0)
		                    FROM power_intervals pi
		                   WHERE pi.report_id = r.id AND pi.state = 'served' AND pi.source = 'generator' AND pi.basis = 'observed'))::float8
		 FROM daily_reports r
		 WHERE r.site_id = ANY($1::uuid[]) AND r.status = 'approved' AND r.report_date BETWEEN $2 AND $3`,
		siteIDs, from, to)
	if err != nil {
		return nil, mapErr(err, "")
	}
	defer rows.Close()
	for rows.Next() {
		var siteID string
		var date time.Time
		var hours float64
		if err := rows.Scan(&siteID, &date, &hours); err != nil {
			return nil, fmt.Errorf("scanning generator hours: %w", err)
		}
		if out[siteID] == nil {
			out[siteID] = map[string]float64{}
		}
		out[siteID][date.Format("2006-01-02")] = hours
	}
	return out, rows.Err()
}
