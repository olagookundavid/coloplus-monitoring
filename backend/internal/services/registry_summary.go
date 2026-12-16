package services

import (
	"context"
	"sort"
	"strings"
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
	maxSummaryPicked    = 50
	// maxHourlyDays is the longest range that also gets an hour-by-hour series,
	// for the hour-by-day grid of a month or less.
	maxHourlyDays = 31
)

// SummaryInput selects the range, scope and the length of the site list.
type SummaryInput struct {
	// From and To are the first and last day asked for, as local days.
	From, To time.Time
	Region   string
	// SiteIDs narrows the answer to the sites picked (at most maxSummaryPicked);
	// empty means every site the person can see.
	SiteIDs []string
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
	// RestoredOutages were restored inside the day; OpenOutages were still down at
	// its end (for today, still down now). They add up to Outages.
	RestoredOutages, OpenOutages int
	// ClosedSites have a final report made from the registry; ClosingSites are
	// the other counted sites of a finished day, which has not closed yet.
	// CarriedOverSites opened the day already down.
	ClosedSites, ClosingSites, CarriedOverSites int
	// Live is set for today, which is still going; Partial for a day whose
	// figures cover only part of it (today, up to the current minute).
	Live, Partial bool
	// GeneratorHours is shown to whoever holds registry.detail; nil without it.
	GeneratorHours *float64
	// FiguredSites is how many of the counted sites contribute figures.
	FiguredSites int
}

// SummaryTotals covers the whole range.
type SummaryTotals struct {
	AvailabilityPercent *float64
	DowntimeMinutes     int
	// Outages counts each outage that touches the range once, by incident.
	// RestoredOutages were restored inside the range and OpenOutages were not (still
	// down at its end, or restored after it); they add up to Outages. MTTRMinutes
	// is the mean whole duration, DOWN entry to UP entry, of the restored ones,
	// nil when none was: an open outage is not restored and is left out.
	Outages         int
	RestoredOutages int
	OpenOutages     int
	MTTRMinutes     *float64
	AssumedMinutes  int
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
	From, To     time.Time
	SitesInScope int
	Days         []SummaryDay
	// Hours is one entry for every hour that has begun in a range of at most
	// maxHourlyDays days; empty for a longer range.
	Hours          []SummaryHour
	Totals         SummaryTotals
	TopSites       []SummarySite
	TopSitesCapped bool
}

// SummaryHour is one local hour across the sites on the registry. The current
// hour counts only the minutes gone by.
type SummaryHour struct {
	At                  time.Time
	Sites               int
	DowntimeMinutes     int
	AvailabilityPercent *float64
	Partial             bool
}

type siteAcc struct {
	site              domain.Site
	downtime, window  int
	outages, siteDays int
}

// Summary adds the registry's days up across the sites a person can see, today
// included as a day still going (up to the current minute). Everyone reads the
// registry's own figures, the same as a site's day view; only the generator
// hours need registry.detail.
func (s *RegistryService) Summary(ctx context.Context, actor domain.Actor, in SummaryInput) (RegistrySummary, error) {
	if !actor.Can(domain.PermRegistryRead) {
		return RegistrySummary{}, apperrors.ErrForbidden
	}
	now := s.clock.Now()
	first, last := s.midnight(in.From), s.midnight(in.To)
	today := s.midnight(now)
	switch {
	case first.After(last):
		return RegistrySummary{}, invalid("the first day cannot be after the last")
	case last.After(today):
		return RegistrySummary{}, invalid("the last day you can ask for is today, %s", dateString(today))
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
	if picked := uniqueStrings(in.SiteIDs); len(picked) > 0 {
		if len(picked) > maxSummaryPicked {
			return RegistrySummary{}, invalid("pick at most %d sites", maxSummaryPicked)
		}
		for _, id := range picked {
			if !actor.CanAccessSite(id) {
				return RegistrySummary{}, apperrors.ErrNotFound
			}
			site, err := s.sites.GetByID(ctx, id)
			if err != nil {
				return RegistrySummary{}, err
			}
			if in.Region == "" || site.Region == in.Region {
				sites = append(sites, site)
			}
		}
	} else {
		var err error
		if sites, err = s.scopedSites(ctx, actor, in.Region); err != nil {
			return RegistrySummary{}, err
		}
	}

	detail := actor.Can(domain.PermRegistryDetail)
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
	if windowEnd.After(now) {
		windowEnd = now
	}

	type hourAcc struct{ sites, window, down int }
	var hourly []hourAcc
	if dayCount <= maxHourlyDays {
		hourly = make([]hourAcc, dayCount*24)
	}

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
		// Whether a finished day has been closed: a report is only looked at for
		// that, so a draft is never shown, and today has none yet.
		status, err := s.reports.StatusForSitesOnDates(ctx, ids, utcDates)
		if err != nil {
			return RegistrySummary{}, err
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
				we := de
				if we.After(now) {
					we = now
				}
				d := days[i]
				d.Sites++
				acc.siteDays++
				carry := domain.CarryOver(evs, ds, de)
				carried := carry.OpenedDownSince != nil
				if carried {
					d.CarriedOverSites++
				}
				if rep, ok := status[ports.DayKey(site.ID, utcDates[i])]; ok && rep.Status == domain.ReportApproved && rep.Source == domain.SourceRegistry {
					d.ClosedSites++
				} else if ds.Before(today) {
					d.ClosingSites++
				}
				f := domain.RegistryDayFigures(evs, ds, we)
				if detail {
					d.gen += domain.GeneratorMinutes(evs, ds, we) / 60
				}
				if hourly != nil {
					for h, cell := range domain.RegistryHours(evs, ds, we) {
						if cell.Status == "" {
							continue
						}
						hs := ds.Add(time.Duration(h) * time.Hour)
						he := hs.Add(time.Hour)
						if he.After(we) {
							he = we
						}
						slot := &hourly[i*24+h]
						slot.sites++
						slot.window += int(he.Sub(hs) / time.Minute)
						slot.down += cell.DownMinutes
					}
				}
				d.FiguredSites++
				d.window += f.WindowMinutes
				d.DowntimeMinutes += f.DowntimeMinutes
				d.Outages += f.Outages
				d.RestoredOutages += f.RestoredOutages
				d.OpenOutages += f.OpenOutages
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
		if detail {
			h := d.gen
			d.GeneratorHours = &h
		}
		d.Live = dayStarts[i].Equal(today)
		d.Partial = d.Live
		out.Days[i] = d.SummaryDay
	}
	for i, slot := range hourly {
		if slot.sites == 0 {
			continue
		}
		at := dayStarts[i/24].Add(time.Duration(i%24) * time.Hour)
		h := SummaryHour{At: at, Sites: slot.sites, DowntimeMinutes: slot.down, Partial: at.Add(time.Hour).After(now)}
		if slot.window > 0 {
			a := 100 * float64(slot.window-slot.down) / float64(slot.window)
			h.AvailabilityPercent = &a
		}
		out.Hours = append(out.Hours, h)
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
		out.Totals.RestoredOutages = stats.Restored
		out.Totals.OpenOutages = stats.Count - stats.Restored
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

// uniqueStrings drops blanks and repeats, keeping the first of each in order.
func uniqueStrings(in []string) []string {
	seen := make(map[string]struct{}, len(in))
	out := make([]string, 0, len(in))
	for _, v := range in {
		v = strings.TrimSpace(v)
		if v == "" {
			continue
		}
		if _, ok := seen[v]; ok {
			continue
		}
		seen[v] = struct{}{}
		out = append(out, v)
	}
	return out
}
