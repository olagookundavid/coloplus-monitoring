package services

import (
	"context"
	"fmt"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
)

// maxHourlyExportRows keeps one hourly file to a size a spreadsheet opens.
const maxHourlyExportRows = 100_000

// HourlyUptimeInput selects the days and sites of an hourly export.
type HourlyUptimeInput struct {
	From, To time.Time
	Region   string
	// SiteIDs narrows the file to the sites picked; empty means every site the
	// person can see.
	SiteIDs []string
}

// HourlyUptimeRow is one site and one local hour that has begun.
type HourlyUptimeRow struct {
	Site domain.Site
	// Start is the start of the hour, local time.
	Start time.Time
	Hour  int
	// Status is up, down, partly_down or pending_confirmation (for staff only: a
	// person who sees the customer's limited view gets up, up is up).
	Status        string
	DownMinutes   int
	WindowMinutes int
}

// HourlyUptimeExport is the data behind the hourly CSV.
type HourlyUptimeExport struct {
	From, To    time.Time
	Timezone    string
	GeneratedAt time.Time
	Rows        []HourlyUptimeRow
}

// HourlyUptime lists, for every site on the registry and every hour of the
// range that has begun, how the site stood: one row each. It reads the same
// entries as every other registry figure, so the numbers match the screens.
// The current hour counts only the minutes gone by. An export is audited.
func (s *RegistryService) HourlyUptime(ctx context.Context, actor domain.Actor, in HourlyUptimeInput) (HourlyUptimeExport, error) {
	if !actor.Can(domain.PermExportsCreate) || !actor.Can(domain.PermRegistryRead) {
		return HourlyUptimeExport{}, apperrors.ErrForbidden
	}
	now := s.clock.Now()
	first, last := s.midnight(in.From), s.midnight(in.To)
	today := s.midnight(now)
	switch {
	case in.From.IsZero() || in.To.IsZero():
		return HourlyUptimeExport{}, invalid("give the first and last day to export")
	case first.After(last):
		return HourlyUptimeExport{}, invalid("the first day cannot be after the last")
	case last.After(today):
		return HourlyUptimeExport{}, invalid("the last day cannot be in the future")
	}
	dayCount := int(last.Sub(first)/(24*time.Hour)) + 1
	if dayCount > maxHourlyDays {
		return HourlyUptimeExport{}, invalid("an hourly file covers at most %d days; pick a shorter range", maxHourlyDays)
	}

	var sites []domain.Site
	if picked := uniqueStrings(in.SiteIDs); len(picked) > 0 {
		if len(picked) > maxSummaryPicked {
			return HourlyUptimeExport{}, invalid("pick at most %d sites", maxSummaryPicked)
		}
		for _, id := range picked {
			if !actor.CanAccessSite(id) {
				return HourlyUptimeExport{}, apperrors.ErrNotFound
			}
			site, err := s.sites.GetByID(ctx, id)
			if err != nil {
				return HourlyUptimeExport{}, err
			}
			if in.Region == "" || site.Region == in.Region {
				sites = append(sites, site)
			}
		}
	} else {
		var err error
		if sites, err = s.scopedSites(ctx, actor, in.Region); err != nil {
			return HourlyUptimeExport{}, err
		}
	}
	if len(sites)*dayCount*24 > maxHourlyExportRows {
		return HourlyUptimeExport{}, invalid("that is too many rows; pick fewer days or fewer sites")
	}
	customerView := actor.Can(domain.PermPublishedRead)

	out := HourlyUptimeExport{From: first, To: last, Timezone: s.loc.String(), GeneratedAt: now}
	for from := 0; from < len(sites); from += summaryChunk {
		if err := ctx.Err(); err != nil {
			return HourlyUptimeExport{}, err
		}
		to := from + summaryChunk
		if to > len(sites) {
			to = len(sites)
		}
		chunk := sites[from:to]
		ids := make([]string, len(chunk))
		for i, site := range chunk {
			ids[i] = site.ID
		}
		ops, err := s.repo.Operations(ctx, ids)
		if err != nil {
			return HourlyUptimeExport{}, err
		}
		events, err := s.repo.ActiveEvents(ctx, ids, first)
		if err != nil {
			return HourlyUptimeExport{}, err
		}
		bySite := groupBySite(events)
		for _, site := range chunk {
			start := ops[site.ID].RegistryStartedOn
			if start == nil {
				continue
			}
			evs := bySite[site.ID]
			for i := 0; i < dayCount; i++ {
				ds := first.AddDate(0, 0, i)
				if dateString(time.Date(ds.Year(), ds.Month(), ds.Day(), 0, 0, 0, 0, time.UTC)) < dateString(*start) {
					continue
				}
				we := ds.AddDate(0, 0, 1)
				if we.After(now) {
					we = now
				}
				for h, cell := range domain.RegistryHours(evs, ds, we) {
					if cell.Status == "" {
						continue
					}
					hs := ds.Add(time.Duration(h) * time.Hour)
					he := hs.Add(time.Hour)
					if he.After(we) {
						he = we
					}
					status := cell.Status
					switch status {
					case "mixed":
						status = "partly_down"
					case domain.StatusPendingConfirmation:
						if customerView {
							status = domain.StatusUp
						}
					}
					out.Rows = append(out.Rows, HourlyUptimeRow{
						Site: site, Start: hs, Hour: h, Status: status,
						DownMinutes: cell.DownMinutes, WindowMinutes: int(he.Sub(hs) / time.Minute),
					})
				}
			}
		}
	}

	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		meta := map[string]any{
			"export": "hourly_uptime", "from": dateString(first), "to": dateString(last),
			"sites": len(sites), "rows": len(out.Rows),
		}
		if ids := uniqueStrings(in.SiteIDs); len(ids) == 1 {
			meta["site_id"] = ids[0]
		} else if len(ids) > 1 {
			meta["site_ids"] = ids
		}
		if in.Region != "" {
			meta["region"] = in.Region
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "export.hourly_uptime", EntityType: "export",
			EntityID: fmt.Sprintf("hourly_uptime:%s:%s", dateString(first), dateString(last)), Metadata: meta,
		})
	})
	if err != nil {
		return HourlyUptimeExport{}, err
	}
	return out, nil
}
