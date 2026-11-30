package services

import (
	"context"
	"sort"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
	"coloplus-backend/internal/ports"
)

// TrackView is one track's current value and since when.
type TrackView struct {
	Value string
	Since *time.Time
}

// BoardReason says why a site is down. The customer gets the component only.
type BoardReason struct {
	Code      string
	Component string
	Subgroup  string
	Label     string
	Note      string
}

// BoardSite is one row of the board.
type BoardSite struct {
	Site          domain.Site
	Status        string
	StatusSince   *time.Time
	StatusAssumed bool
	Reason        *BoardReason
	IncidentID    string
	// Generator and Grid are Coloplus-only, nil for the customer.
	Generator *TrackView
	Grid      *TrackView
	Today     domain.RegistryFigures
	Pending   int
	CanChange bool
	// Fuel and Voltage are Coloplus-only, nil for the customer. Fuel is an
	// estimate; Voltage is simulated, and has no reading while the site is down.
	Fuel    *BoardFuel
	Voltage *BoardVoltage
}

// BoardFuel is the site's estimated tank level.
type BoardFuel struct {
	Litres          float64
	HoursLeft       *float64
	ThresholdLitres *float64
	Low             bool
}

// BoardVoltage is the last simulated hourly reading. Volts is nil while the site
// is down, when there is no supply to read.
type BoardVoltage struct {
	Hour  time.Time
	Volts *float64
}

// BoardSummary counts what the tiles show.
type BoardSummary struct {
	Up, Down, GeneratorsRunning, LowFuel, DowntimeMinutesToday int
}

// Board is the registry's home page.
type Board struct {
	AsOf    time.Time
	Summary BoardSummary
	Sites   []BoardSite
}

// scopedSites lists the active sites a person may see, paging through all of them.
func (s *RegistryService) scopedSites(ctx context.Context, actor domain.Actor, region string) ([]domain.Site, error) {
	const page = 500
	var all []domain.Site
	for offset := 0; ; offset += page {
		sites, _, err := s.sites.List(ctx, ports.SiteFilter{
			AllSites: actor.AllSites, SiteIDs: actor.SiteIDList(), Status: domain.SiteActive, Region: region,
			Limit: page, Offset: offset,
		})
		if err != nil {
			return nil, err
		}
		all = append(all, sites...)
		if len(sites) < page {
			return all, nil
		}
	}
}

func groupBySite(events []domain.RegistryEvent) map[string][]domain.RegistryEvent {
	out := map[string][]domain.RegistryEvent{}
	for _, e := range events {
		out[e.SiteID] = append(out[e.SiteID], e)
	}
	return out
}

func (s *RegistryService) midnight(t time.Time) time.Time {
	y, m, d := t.In(s.loc).Date()
	return time.Date(y, m, d, 0, 0, 0, 0, s.loc)
}

func sinceOrNil(t time.Time) *time.Time {
	if t.IsZero() {
		return nil
	}
	return &t
}

// Board shows every site the person can see: up or down now, since when and why,
// and today's figures, with the sites that are down first.
func (s *RegistryService) Board(ctx context.Context, actor domain.Actor, region string) (Board, error) {
	if !actor.Can(domain.PermRegistryRead) {
		return Board{}, apperrors.ErrForbidden
	}
	sites, err := s.scopedSites(ctx, actor, region)
	if err != nil {
		return Board{}, err
	}
	now := s.clock.Now()
	board := Board{AsOf: now, Sites: make([]BoardSite, 0, len(sites))}
	if len(sites) == 0 {
		return board, nil
	}
	ids := make([]string, len(sites))
	for i, site := range sites {
		ids[i] = site.ID
	}
	dayStart := s.midnight(now)
	events, err := s.repo.ActiveEvents(ctx, ids, dayStart)
	if err != nil {
		return Board{}, err
	}
	bySite := groupBySite(events)
	reasons, err := s.reasonMap(ctx)
	if err != nil {
		return Board{}, err
	}
	staff := isStaff(actor)
	var pending map[string]int
	if staff {
		if pending, err = s.repo.PendingCounts(ctx, ids); err != nil {
			return Board{}, err
		}
	}
	canRecord := actor.Can(domain.PermRegistryRecord)

	// Fuel and the last voltage reading are Coloplus's own: staff only, and fuel
	// only for those who may read it.
	var fuels map[string]siteFuel
	var voltage map[string]domain.VoltageReading
	if staff {
		if actor.Can(domain.PermFuelRead) && s.fuel != nil {
			if fuels, err = fuelEstimates(ctx, s.fuel, s.reports, s.repo, sites, now, s.loc); err != nil {
				return Board{}, err
			}
		}
		if voltage, err = s.repo.LatestVoltage(ctx, ids); err != nil {
			return Board{}, err
		}
	}

	for _, site := range sites {
		ev := bySite[site.ID]
		st := domain.StateAt(ev, domain.TrackStatus, now)
		row := BoardSite{
			Site: site, Status: st.Value, StatusSince: sinceOrNil(st.Since),
			Today:     domain.RegistryDayFigures(ev, dayStart, now),
			CanChange: canRecord && actor.CanAccessSite(site.ID),
		}
		// Assumed until someone enters a status today.
		row.StatusAssumed = true
		for _, e := range ev {
			if e.Track == domain.TrackStatus && e.Counts() && !e.OccurredAt.Before(dayStart) {
				row.StatusAssumed = false
				break
			}
		}
		if st.Event != nil {
			row.IncidentID = st.Event.IncidentID
			if st.Value == domain.StatusDown {
				row.Reason = boardReason(reasons[st.Event.ReasonCode], st.Event.Note, staff)
			}
		}
		if staff {
			g, gr := domain.StateAt(ev, domain.TrackGenerator, now), domain.StateAt(ev, domain.TrackGrid, now)
			row.Generator = &TrackView{Value: g.Value, Since: sinceOrNil(g.Since)}
			row.Grid = &TrackView{Value: gr.Value, Since: sinceOrNil(gr.Since)}
			row.Pending = pending[site.ID]
			if g.Value == domain.GeneratorRunning {
				board.Summary.GeneratorsRunning++
			}
			if f, ok := fuels[site.ID]; ok && f.Estimate.Available && f.Estimate.Litres != nil {
				low := f.Estimate.LowAgainst(f.ThresholdLitres, s.fuelLowHours)
				row.Fuel = &BoardFuel{Litres: *f.Estimate.Litres, HoursLeft: f.Estimate.HoursRemaining, ThresholdLitres: f.ThresholdLitres, Low: low}
				if low {
					board.Summary.LowFuel++
				}
			}
			if v, ok := voltage[site.ID]; ok {
				bv := &BoardVoltage{Hour: v.HourStart}
				// No reading while down, and none for an hour a later entry shows was down.
				if st.Value != domain.StatusDown && !hourWasDown(ev, v.HourStart, v.HourStart.Add(time.Hour)) {
					volts := v.Volts
					bv.Volts = &volts
				}
				row.Voltage = bv
			}
		}
		if row.Status == domain.StatusDown {
			board.Summary.Down++
		} else {
			board.Summary.Up++
		}
		board.Summary.DowntimeMinutesToday += row.Today.DowntimeMinutes
		board.Sites = append(board.Sites, row)
	}
	sort.SliceStable(board.Sites, func(i, j int) bool {
		a, b := board.Sites[i], board.Sites[j]
		if (a.Status == domain.StatusDown) != (b.Status == domain.StatusDown) {
			return a.Status == domain.StatusDown
		}
		if a.Status == domain.StatusDown && a.StatusSince != nil && b.StatusSince != nil && !a.StatusSince.Equal(*b.StatusSince) {
			return a.StatusSince.Before(*b.StatusSince)
		}
		return a.Site.Name < b.Site.Name
	})
	return board, nil
}

func (s *RegistryService) reasonMap(ctx context.Context) (map[string]domain.DowntimeReason, error) {
	list, err := s.repo.Reasons(ctx, false)
	if err != nil {
		return nil, err
	}
	out := make(map[string]domain.DowntimeReason, len(list))
	for _, r := range list {
		out[r.Code] = r
	}
	return out, nil
}

func boardReason(r domain.DowntimeReason, note string, staff bool) *BoardReason {
	if r.Code == "" {
		return nil
	}
	if !staff {
		return &BoardReason{Component: r.Component, Label: capital(r.Component)}
	}
	return &BoardReason{Code: r.Code, Component: r.Component, Subgroup: r.Subgroup, Label: r.Label, Note: note}
}

// DaySegment is a stretch of one track.
type DaySegment struct {
	Track      string
	Value      string
	From, To   time.Time
	Assumed    bool
	Reason     *BoardReason
	IncidentID string
}

// ReportRef points at the day's report.
type ReportRef struct {
	ID, Status, Source string
}

// RegistryDay is one local day of a site's record.
type RegistryDay struct {
	Date time.Time
	// Basis is live for staff and for today, approved for a customer's past day
	// that has an approved report, closing for a registry day the system has not
	// closed yet (between midnight and the close, or until a closed month is
	// reopened) and awaiting_approval for a day typed by hand that has no
	// approved report.
	Basis    string
	Segments []DaySegment
	Hours    []domain.RegistryHour
	// Volts is the simulated reading for each hour, nil where there is none.
	// Coloplus-only.
	Volts  []*float64
	Totals *domain.RegistryFigures
	Report *ReportRef
	// Closed is set when the system has closed the day: an approved report made
	// from the registry exists. Revision is that report's revision; RevisedAt is
	// when it was made, only for a revision after the first (a late change to the
	// day). CarriedOverFrom is the day the site went down when it was already
	// down at midnight; ContinuesNextDay is set for a closed day that ended down.
	Closed           bool
	Revision         int
	RevisedAt        *time.Time
	CarriedOverFrom  *time.Time
	ContinuesNextDay bool
}

// markClosed fills the closed-day fields from the day's report: the system's own
// approved report made from the registry.
func (d *RegistryDay) markClosed(rep domain.DailyReport, carry domain.DayCarry) {
	if rep.Status != domain.ReportApproved || rep.Source != domain.SourceRegistry {
		return
	}
	d.Closed, d.Revision = true, rep.Revision
	if rep.Revision > 1 && rep.ReviewedAt != nil {
		at := *rep.ReviewedAt
		d.RevisedAt = &at
	}
	d.ContinuesNextDay = carry.EndsDown
}

// SiteRegistry is a site's days and, for staff, the list of changes.
type SiteRegistry struct {
	Days   []RegistryDay
	Events []domain.RegistryEvent
}

const maxRegistryDays = 92

// SiteDays lays out a site's record day by day, newest first. A customer sees
// today live and earlier days only from approved reports.
func (s *RegistryService) SiteDays(ctx context.Context, actor domain.Actor, siteID string, from, to time.Time) (SiteRegistry, error) {
	if !actor.Can(domain.PermRegistryRead) {
		return SiteRegistry{}, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return SiteRegistry{}, apperrors.ErrNotFound
	}
	if _, err := s.sites.GetByID(ctx, siteID); err != nil {
		return SiteRegistry{}, err
	}
	now := s.clock.Now()
	first, last := s.midnight(from), s.midnight(to)
	if today := s.midnight(now); last.After(today) {
		last = today
	}
	if first.After(last) {
		return SiteRegistry{}, invalid("the first day cannot be after the last")
	}
	if int(last.Sub(first)/(24*time.Hour))+1 > maxRegistryDays {
		return SiteRegistry{}, invalid("ask for at most %d days at a time", maxRegistryDays)
	}
	staff := isStaff(actor)
	ops, err := s.repo.Operations(ctx, []string{siteID})
	if err != nil {
		return SiteRegistry{}, err
	}
	registryStart := ops[siteID].RegistryStartedOn
	events, err := s.repo.ActiveEvents(ctx, []string{siteID}, first)
	if err != nil {
		return SiteRegistry{}, err
	}
	reasons, err := s.reasonMap(ctx)
	if err != nil {
		return SiteRegistry{}, err
	}

	var dates []time.Time
	for d := last; !d.Before(first); d = d.AddDate(0, 0, -1) {
		dates = append(dates, time.Date(d.Year(), d.Month(), d.Day(), 0, 0, 0, 0, time.UTC))
	}
	live, err := s.reports.StatusForSitesOnDates(ctx, []string{siteID}, dates)
	if err != nil {
		return SiteRegistry{}, err
	}
	var approved map[string]domain.DailyReport
	if !staff {
		approved = map[string]domain.DailyReport{}
		list, err := s.reports.ApprovedBetween(ctx, siteID, dates[len(dates)-1], dates[0])
		if err != nil {
			return SiteRegistry{}, err
		}
		for _, r := range list {
			approved[ports.DayKey(siteID, r.Date)] = r
		}
	}

	var volts map[time.Time]float64
	if staff {
		readings, err := s.repo.Voltage(ctx, []string{siteID}, first, last.AddDate(0, 0, 1))
		if err != nil {
			return SiteRegistry{}, err
		}
		volts = make(map[time.Time]float64, len(readings))
		for _, r := range readings {
			volts[r.HourStart.UTC()] = r.Volts
		}
	}

	out := SiteRegistry{}
	today := s.midnight(now)
	for _, utcDate := range dates {
		dayStart := time.Date(utcDate.Year(), utcDate.Month(), utcDate.Day(), 0, 0, 0, 0, s.loc)
		windowEnd := dayStart.Add(24 * time.Hour)
		if windowEnd.After(now) {
			windowEnd = now
		}
		day := RegistryDay{Date: dayStart, Basis: "live"}
		dayEvents := events
		carry := domain.CarryOver(events, dayStart, dayStart.Add(24*time.Hour))
		if carry.OpenedDownSince != nil {
			since := carry.OpenedDownSince.In(s.loc)
			day.CarriedOverFrom = &since
		}
		if !staff && dayStart.Before(today) {
			rep, ok := approved[ports.DayKey(siteID, utcDate)]
			if !ok {
				day.Basis = "awaiting_approval"
				if registryStart != nil && dateString(utcDate) >= dateString(*registryStart) {
					day.Basis = "closing"
				}
				out.Days = append(out.Days, day)
				continue
			}
			day.Basis = "approved"
			day.Report = &ReportRef{ID: rep.ID, Status: string(rep.Status), Source: string(rep.Source)}
			day.markClosed(rep, carry)
			// Drawn from what the report says: reported time is confirmed, the
			// rest of the day is assumed.
			spans, hours, figures := domain.ReportDay(rep.Intervals, dayStart, windowEnd)
			day.Totals, day.Hours = &figures, hours
			for _, sp := range spans {
				day.Segments = append(day.Segments, DaySegment{Track: string(domain.TrackStatus), Value: sp.Value, From: sp.From, To: sp.To, Assumed: sp.Assumed})
			}
			out.Days = append(out.Days, day)
			continue
		} else if r, ok := live[ports.DayKey(siteID, utcDate)]; ok && staff {
			day.Report = &ReportRef{ID: r.ID, Status: string(r.Status), Source: string(r.Source)}
			day.markClosed(r, carry)
		}
		figures := domain.RegistryDayFigures(dayEvents, dayStart, windowEnd)
		day.Totals = &figures
		day.Hours = domain.RegistryHours(dayEvents, dayStart, windowEnd)
		if staff {
			day.Volts = s.dayVoltage(volts, dayStart)
			// A reading stored before a late DOWN entry is not shown for an hour
			// that now reads down: there was no supply to read.
			for h, cell := range day.Hours {
				if cell.Status != domain.StatusUp && h < len(day.Volts) {
					day.Volts[h] = nil
				}
			}
		}
		tracks := []domain.RegistryTrack{domain.TrackStatus}
		if staff {
			tracks = append(tracks, domain.TrackGenerator, domain.TrackGrid)
		}
		firstStatus := firstStatusEntry(dayEvents, dayStart, windowEnd)
		for _, tr := range tracks {
			for _, sp := range domain.RegistrySpans(dayEvents, tr, dayStart, windowEnd) {
				seg := DaySegment{Track: string(tr), Value: sp.Value, From: sp.From, To: sp.To}
				if tr == domain.TrackStatus && sp.Value == domain.StatusUp && (firstStatus == nil || sp.From.Before(*firstStatus)) {
					seg.Assumed = true
				}
				if sp.Event != nil {
					seg.IncidentID = sp.Event.IncidentID
					if tr == domain.TrackStatus && sp.Value == domain.StatusDown {
						seg.Reason = boardReason(reasons[sp.Event.ReasonCode], sp.Event.Note, staff)
					}
				}
				day.Segments = append(day.Segments, seg)
			}
		}
		out.Days = append(out.Days, day)
	}
	if staff {
		if out.Events, err = s.repo.SiteEvents(ctx, siteID, first, windowEndOf(last, now, s.loc)); err != nil {
			return SiteRegistry{}, err
		}
	}
	return out, nil
}

func windowEndOf(lastDay, now time.Time, loc *time.Location) time.Time {
	end := lastDay.AddDate(0, 0, 1)
	if end.After(now) {
		return now
	}
	return end
}

func firstStatusEntry(events []domain.RegistryEvent, from, to time.Time) *time.Time {
	var first *time.Time
	for _, e := range events {
		if e.Track == domain.TrackStatus && e.Counts() && !e.OccurredAt.Before(from) && e.OccurredAt.Before(to) {
			t := e.OccurredAt
			if first == nil || t.Before(*first) {
				first = &t
			}
		}
	}
	return first
}

// OutageFilterInput selects outages by day or period.
type OutageFilterInput struct {
	SiteID   string
	From, To time.Time
	Status   string
	// Region narrows to one region's sites; empty means every region.
	Region string
	Limit  int
	Offset int
}

// RegistryOutage is one outage incident the registry opened.
type RegistryOutage struct {
	ports.OutageRow
	Reason *BoardReason
}

// Outages lists the outage incidents that registry entries opened, for a day or
// a period. The customer sees each one as it stands, without the owner or notes.
func (s *RegistryService) Outages(ctx context.Context, actor domain.Actor, in OutageFilterInput) ([]RegistryOutage, int, error) {
	if !actor.Can(domain.PermRegistryRead) {
		return nil, 0, apperrors.ErrForbidden
	}
	if in.SiteID != "" && !actor.CanAccessSite(in.SiteID) {
		return nil, 0, apperrors.ErrNotFound
	}
	if in.To.IsZero() {
		in.To = s.clock.Now()
	}
	if in.From.IsZero() {
		in.From = in.To.AddDate(0, 0, -7)
	}
	if in.To.Sub(in.From) > 400*24*time.Hour {
		return nil, 0, invalid("ask for at most a year at a time")
	}
	f := ports.OutageFilter{AllSites: actor.AllSites, SiteIDs: actor.SiteIDList(), From: in.From, To: in.To, Status: in.Status, Region: in.Region, Limit: in.Limit, Offset: in.Offset}
	if in.SiteID != "" {
		f.AllSites, f.SiteIDs = false, []string{in.SiteID}
	}
	rows, total, err := s.repo.Outages(ctx, f)
	if err != nil {
		return nil, 0, err
	}
	reasons, err := s.reasonMap(ctx)
	if err != nil {
		return nil, 0, err
	}
	staff := isStaff(actor)
	out := make([]RegistryOutage, len(rows))
	for i, r := range rows {
		if !staff {
			r.OwnerID = ""
		}
		out[i] = RegistryOutage{OutageRow: r, Reason: boardReason(reasons[r.ReasonCode], "", staff)}
	}
	return out, total, nil
}
