package services

import (
	"context"
	"sort"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
	"coloplus-backend/internal/ports"
)

// maxSummaryDays is the longest range one summary covers.
const maxSummaryDays = 92

// summaryChunk is how many sites are read together. The summary reads the
// entries, start dates and report status of a chunk in one query each, folds
// them in memory and moves on, so memory follows the chunk and not the number
// of sites in scope.
const summaryChunk = 200

const (
	defaultSummarySites = 10
	maxSummarySites     = 50
)

// SummaryInput selects the range, scope and the length of the site list.
type SummaryInput struct {
	// From and To are the first and last day asked for, as local days.
	From, To time.Time
	Region   string
	SiteID   string
	// Sites is how many sites with the most downtime to list; the default is 10.
	Sites int
}

// SummaryDay is one local day across the sites in scope that were on the
// registry that day.
type SummaryDay struct {
	Date time.Time
	// Sites is how many sites on the registry that day are counted.
	Sites int
	// DowntimeMinutes and Outages add up the sites' figures for the day.
	// Outages counts an outage on every day it touches.
	DowntimeMinutes int
	Outages         int
	// AvailabilityPercent weights each site by its minutes; nil when no site
	// was on the registry, so the day is a gap and not a zero.
	AvailabilityPercent *float64
	// AssumedMinutes is up time nobody entered. It is assumed, never confirmed.
	AssumedMinutes int
	// ClosedSites have a final report made from the registry; ClosingSites are
	// the other counted sites, whose day has not closed. CarriedOverSites opened
	// the day already down.
	ClosedSites, ClosingSites, CarriedOverSites int
	// GeneratorHours is Coloplus-only; nil for the customer.
	GeneratorHours *float64
	// FiguredSites is how many of the counted sites contribute figures: all of
	// them for staff; for a customer only the days with an approved report.
	FiguredSites int
}

// SummaryTotals covers the whole range.
type SummaryTotals struct {
	AvailabilityPercent *float64
	DowntimeMinutes     int
	// Outages counts each outage once, by incident; MTTRMinutes is the mean
	// whole duration of those restored inside the range, nil when none was.
	Outages        int
	MTTRMinutes    *float64
	AssumedMinutes int
	// Sites on the registry at any point in the range; Days in the range;
	// SiteDays the site-days counted.
	Sites, Days, SiteDays int
}

// SummarySite is one site's share of the range.
type SummarySite struct {
	Site                domain.Site
	AvailabilityPercent *float64
	DowntimeMinutes     int
	Outages             int
	SiteDays            int
}

// RegistrySummary is the range summary.
type RegistrySummary struct {
	From, To       time.Time
	SitesInScope   int
	Days           []SummaryDay
	Totals         SummaryTotals
	TopSites       []SummarySite
	TopSitesCapped bool
}

type siteAcc struct {
	site              domain.Site
	downtime, window  int
	outages, siteDays int
}

// Summary adds the registry's finished days up across the sites a person can
// see. Staff read the registry's own figures, the same as a site's day view.
// A customer reads what the day view shows them: only days with an approved
// report, drawn from that report, with time the report does not cover assumed.
func (s *RegistryService) Summary(ctx context.Context, actor domain.Actor, in SummaryInput) (RegistrySummary, error) {
	if !actor.Can(domain.PermRegistryRead) {
		return RegistrySummary{}, apperrors.ErrForbidden
	}
	first, last := s.midnight(in.From), s.midnight(in.To)
	yesterday := s.midnight(s.clock.Now()).AddDate(0, 0, -1)
	switch {
	case first.After(last):
		return RegistrySummary{}, invalid("the first day cannot be after the last")
	case last.After(yesterday):
		return RegistrySummary{}, invalid("the summary covers finished days only; the last day you can ask for is %s", dateString(yesterday))
	}
	dayCount := int(last.Sub(first)/(24*time.Hour)) + 1
	if dayCount > maxSummaryDays {
		return RegistrySummary{}, invalid("ask for at most %d days at a time", maxSummaryDays)
	}
	limit := in.Sites
	switch {
	case limit == 0:
		limit = defaultSummarySites
	case limit < 0 || limit > maxSummarySites:
		return RegistrySummary{}, invalid("sites must be between 1 and %d", maxSummarySites)
	}

	var sites []domain.Site
	if in.SiteID != "" {
		if !actor.CanAccessSite(in.SiteID) {
			return RegistrySummary{}, apperrors.ErrNotFound
		}
		site, err := s.sites.GetByID(ctx, in.SiteID)
		if err != nil {
			return RegistrySummary{}, err
		}
		if in.Region == "" || site.Region == in.Region {
			sites = []domain.Site{site}
		}
	} else {
		var err error
		if sites, err = s.scopedSites(ctx, actor, in.Region); err != nil {
			return RegistrySummary{}, err
		}
	}

	staff := isStaff(actor)
	type dayAcc struct {
		SummaryDay
		window int
		gen    float64
	}
	days := make([]*dayAcc, dayCount)
	dayStarts := make([]time.Time, dayCount)
	utcDates := make([]time.Time, dayCount)
	for i := range days {
		ds := first.AddDate(0, 0, i)
		dayStarts[i] = ds
		utcDates[i] = time.Date(ds.Year(), ds.Month(), ds.Day(), 0, 0, 0, 0, time.UTC)
		days[i] = &dayAcc{SummaryDay: SummaryDay{Date: ds}}
	}
	windowEnd := last.AddDate(0, 0, 1)

	accs := make([]*siteAcc, 0, len(sites))
	var totalDown, totalWindow, totalAssumed, totalSiteDays, sitesOnRegistry int
	for from := 0; from < len(sites); from += summaryChunk {
		if err := ctx.Err(); err != nil {
			return RegistrySummary{}, err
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
			return RegistrySummary{}, err
		}
		events, err := s.repo.ActiveEvents(ctx, ids, first)
		if err != nil {
			return RegistrySummary{}, err
		}
		bySite := groupBySite(events)
		var status map[string]domain.DailyReport
		var approved map[string]domain.DailyReport
		if staff {
			if status, err = s.reports.StatusForSitesOnDates(ctx, ids, utcDates); err != nil {
				return RegistrySummary{}, err
			}
		} else {
			list, err := s.reports.ApprovedInRange(ctx, ids, utcDates[0], utcDates[dayCount-1])
			if err != nil {
				return RegistrySummary{}, err
			}
			approved = make(map[string]domain.DailyReport, len(list))
			for _, r := range list {
				approved[ports.DayKey(r.SiteID, r.Date)] = r
			}
		}

		for _, site := range chunk {
			start := ops[site.ID].RegistryStartedOn
			if start == nil {
				continue
			}
			acc := &siteAcc{site: site}
			evs := bySite[site.ID]
			for i, ds := range dayStarts {
				if dateString(utcDates[i]) < dateString(*start) {
					continue
				}
				de := ds.AddDate(0, 0, 1)
				d := days[i]
				d.Sites++
				acc.siteDays++
				carry := domain.CarryOver(evs, ds, de)
				carried := carry.OpenedDownSince != nil
				if carried {
					d.CarriedOverSites++
				}
				var rep domain.DailyReport
				var haveRep bool
				if staff {
					rep, haveRep = status[ports.DayKey(site.ID, utcDates[i])]
				} else {
					rep, haveRep = approved[ports.DayKey(site.ID, utcDates[i])]
				}
				if haveRep && rep.Status == domain.ReportApproved && rep.Source == domain.SourceRegistry {
					d.ClosedSites++
				} else {
					d.ClosingSites++
				}
				var f domain.RegistryFigures
				if staff {
					f = domain.RegistryDayFigures(evs, ds, de)
					d.gen += domain.GeneratorMinutes(evs, ds, de) / 60
				} else {
					if !haveRep {
						continue
					}
					_, _, f = domain.ReportDay(rep.Intervals, ds, de)
				}
				d.FiguredSites++
				d.window += f.WindowMinutes
				d.DowntimeMinutes += f.DowntimeMinutes
				d.Outages += f.Outages
				d.AssumedMinutes += f.AssumedMinutes
				acc.window += f.WindowMinutes
				acc.downtime += f.DowntimeMinutes
				if n := f.Outages; carried && n > 0 {
					acc.outages += n - 1
				} else {
					acc.outages += n
				}
				totalDown += f.DowntimeMinutes
				totalWindow += f.WindowMinutes
				totalAssumed += f.AssumedMinutes
			}
			if acc.siteDays > 0 {
				sitesOnRegistry++
				totalSiteDays += acc.siteDays
				accs = append(accs, acc)
			}
		}
	}

	out := RegistrySummary{From: first, To: last, SitesInScope: len(sites), Days: make([]SummaryDay, dayCount)}
	for i, d := range days {
		if d.window > 0 {
			a := 100 * float64(d.window-d.DowntimeMinutes) / float64(d.window)
			d.AvailabilityPercent = &a
		}
		if staff {
			h := d.gen
			d.GeneratorHours = &h
		}
		out.Days[i] = d.SummaryDay
	}
	out.Totals = SummaryTotals{
		DowntimeMinutes: totalDown, AssumedMinutes: totalAssumed,
		Sites: sitesOnRegistry, Days: dayCount, SiteDays: totalSiteDays,
	}
	if totalWindow > 0 {
		a := 100 * float64(totalWindow-totalDown) / float64(totalWindow)
		out.Totals.AvailabilityPercent = &a
	}

	// Outages and the mean time to restore count each outage once, by incident,
	// and use its whole duration however many days it crossed.
	ids := make([]string, len(accs))
	for i, a := range accs {
		ids[i] = a.site.ID
	}
	if len(ids) > 0 {
		stats, err := s.repo.OutageStats(ctx, ports.OutageFilter{SiteIDs: ids, From: first, To: windowEnd})
		if err != nil {
			return RegistrySummary{}, err
		}
		out.Totals.Outages = stats.Count
		if stats.Restored > 0 {
			m := stats.RestoredSeconds / 60 / float64(stats.Restored)
			out.Totals.MTTRMinutes = &m
		}
	}

	sort.SliceStable(accs, func(i, j int) bool {
		if accs[i].downtime != accs[j].downtime {
			return accs[i].downtime > accs[j].downtime
		}
		return accs[i].site.Name < accs[j].site.Name
	})
	out.TopSitesCapped = len(accs) > limit
	if len(accs) > limit {
		accs = accs[:limit]
	}
	for _, a := range accs {
		row := SummarySite{Site: a.site, DowntimeMinutes: a.downtime, Outages: a.outages, SiteDays: a.siteDays}
		if a.window > 0 {
			p := 100 * float64(a.window-a.downtime) / float64(a.window)
			row.AvailabilityPercent = &p
		}
		out.TopSites = append(out.TopSites, row)
	}
	return out, nil
}
