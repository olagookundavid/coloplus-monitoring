package httpapi

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"coloplus-backend/internal/domain"
	"coloplus-backend/internal/dto"
	apperrors "coloplus-backend/internal/errors"
	"coloplus-backend/internal/services"

	"github.com/gin-gonic/gin"
)

func (a *api) reasonDTO(r domain.DowntimeReason) dto.DowntimeReasonDTO {
	return dto.DowntimeReasonDTO{
		Code: r.Code, Component: r.Component, Subgroup: r.Subgroup, Label: r.Label, NeedsNote: r.NeedsNote,
		IncidentCategory: string(r.IncidentCategory), Active: r.Active,
	}
}

func boardReasonDTO(r *services.BoardReason) *dto.RegistryReasonDTO {
	if r == nil {
		return nil
	}
	out := &dto.RegistryReasonDTO{Code: r.Code, Component: r.Component, Subgroup: r.Subgroup, Label: r.Label, Note: r.Note}
	if r.Code != "" {
		out.Fault = r.Label
	}
	return out
}

func registryIncidentRef(id string) *dto.IncidentRefDTO {
	if id == "" {
		return nil
	}
	return &dto.IncidentRefDTO{ID: id}
}

func figuresDTO(f domain.RegistryFigures) dto.RegistryFiguresDTO {
	return dto.RegistryFiguresDTO{
		DowntimeMinutes: f.DowntimeMinutes, Outages: f.Outages, MttrMinutes: f.MTTRMinutes,
		RestoredOutages: f.RestoredOutages, OpenOutages: f.OpenOutages,
		AvailabilityPercent: f.AvailabilityPercent, AssumedMinutes: f.AssumedMinutes,
	}
}

func (a *api) registryEventDTO(e domain.RegistryEvent, reasons map[string]domain.DowntimeReason) dto.RegistryEventDTO {
	state := string(e.State)
	if e.State == domain.EventPending {
		state = "pending_approval"
	}
	out := dto.RegistryEventDTO{
		ID: e.ID, SiteID: e.SiteID, Track: string(e.Track), Value: e.Value,
		OccurredAt: e.OccurredAt.In(a.loc), EnteredAt: e.EnteredAt.In(a.loc),
		EnteredBy: e.EnteredBy, Note: e.Note, State: state, DecidedBy: e.DecidedBy, DecisionNote: e.DecisionNote,
		VoidedBy: e.VoidedBy, VoidReason: e.VoidReason, IncidentID: e.IncidentID, Incident: registryIncidentRef(e.IncidentID),
		PairID: e.PairID,
	}
	if e.ReasonCode != "" {
		out.Reason = boardReasonDTO(&services.BoardReason{
			Code: e.ReasonCode, Component: reasons[e.ReasonCode].Component, Subgroup: reasons[e.ReasonCode].Subgroup,
			Label: reasons[e.ReasonCode].Label,
		})
	}
	return out
}

func trackString(t *services.TrackView) (*string, *time.Time) {
	if t == nil {
		return nil, nil
	}
	v := t.Value
	return &v, t.Since
}

// downtimeReasons godoc
//
//	@Summary		Faults a site can be marked down for
//	@Description	The two-level list shown in the Mark DOWN form: the component (grid, generator, rectifier, other), then the fault. needs_note means the person must also describe what happened. Retired reasons are left out.
//	@Tags			registry
//	@Produce		json
//	@Success		200	{array}	dto.DowntimeReasonDTO
//	@Router			/api/v1/downtime-reasons [get]
func (a *api) downtimeReasons(c *gin.Context) {
	list, err := a.registry.Reasons(c.Request.Context(), actorFrom(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	out := make([]dto.DowntimeReasonDTO, len(list))
	for i, r := range list {
		out[i] = a.reasonDTO(r)
	}
	c.JSON(http.StatusOK, out)
}

// registryBoard godoc
//
//	@Summary		The uptime registry board
//	@Description	Every site the person can see: up or down now, since when and why (the fault named, never Coloplus's own note), the incident, today's figures so far and today_status (today from midnight to as_of as stretches of the status, for a bar of the day), with the sites that are down first. Generator and grid, fuel and the last kW reading come to whoever holds registry.detail (every role by default, the customer's too; fuel also needs fuel.read). Staff also get status_basis, pending entries, and tracked_until and checkin_due_at (where the site was last checked in to and when the next update is due; DECISIONS 106). Today is live. The assumed and unconfirmed figures are for Coloplus staff only; a customer is never sent them (DECISIONS 085).
//	@Tags			registry
//	@Produce		json
//	@Param			region	query		string	false	"One region"
//	@Success		200		{object}	dto.RegistryBoardResponse
//	@Router			/api/v1/registry/board [get]
func (a *api) registryBoard(c *gin.Context) {
	actor := actorFrom(c)
	b, err := a.registry.Board(c.Request.Context(), actor, c.Query("region"))
	if err != nil {
		a.fail(c, err)
		return
	}
	out := dto.RegistryBoardResponse{
		AsOf: b.AsOf.In(a.loc),
		Summary: dto.RegistrySummaryDTO{
			Up: b.Summary.Up, Down: b.Summary.Down, PendingConfirmation: b.Summary.PendingConfirmation, GeneratorsRunning: b.Summary.GeneratorsRunning,
			LowFuel: b.Summary.LowFuel, DowntimeMinutesToday: b.Summary.DowntimeMinutesToday,
		},
		Sites: make([]dto.RegistryBoardSiteDTO, len(b.Sites)),
	}
	for i, r := range b.Sites {
		basis := "entered"
		if r.StatusAssumed {
			basis = "assumed"
		}
		row := dto.RegistryBoardSiteDTO{
			SiteID: r.Site.ID, SiteName: r.Site.Name, TenantID: r.Site.TenantID, State: r.Site.State,
			Status: r.Status, StatusBasis: basis, Reason: boardReasonDTO(r.Reason),
			Today: figuresDTO(r.Today), Live: true, PendingEntries: r.Pending, CanChange: r.CanChange,
			ConfirmEntryID: r.ConfirmEntryID,
		}
		if actor.Can(domain.PermPublishedRead) {
			row.IncidentID = r.IncidentID
		} else {
			row.Incident = registryIncidentRef(r.IncidentID)
		}
		row.TodayStatus = make([]dto.RegistryStatusSpanDTO, len(r.TodayStatus))
		for j, sp := range r.TodayStatus {
			row.TodayStatus[j] = dto.RegistryStatusSpanDTO{Value: sp.Value, From: sp.From.In(a.loc), To: sp.To.In(a.loc)}
		}
		if r.StatusSince != nil {
			since := r.StatusSince.In(a.loc)
			row.StatusSince = &since
		}
		if r.TrackedUntil != nil {
			t, due := r.TrackedUntil.In(a.loc), r.CheckinDueAt.In(a.loc)
			row.TrackedUntil, row.CheckinDueAt = &t, &due
		}
		if r.Fuel != nil {
			row.Fuel = &dto.RegistryFuelDTO{
				Litres: r.Fuel.Litres, HoursLeft: r.Fuel.HoursLeft, ThresholdLitres: r.Fuel.ThresholdLitres,
				Low: r.Fuel.Low, Basis: "estimate",
			}
		}
		if r.Power != nil {
			row.Power = &dto.RegistryPowerDTO{At: r.Power.At.In(a.loc), IntervalMinutes: int(r.Power.Interval / time.Minute), Period: string(r.Power.Period), KW: r.Power.KW, Amps: r.Power.Amps, Source: domain.ReadingGenerated}
		}
		row.Generator, row.GeneratorSince = trackString(r.Generator)
		row.Grid, row.GridSince = trackString(r.Grid)
		if r.Generator != nil {
			row.PowerMode, row.PowerSources = powerChoiceDTO(r.PowerMode), powerChoiceDTOs(r.PowerSources)
		}
		out.Sites[i] = row
	}
	a.respondNamed(c, http.StatusOK, out)
}

// siteRegistry godoc
//
//	@Summary		A site's record, day by day
//	@Description	Each local day, newest first: the status as stretches (generator and grid too, for whoever holds registry.detail), the 24 hourly cells, the totals (downtime minutes, outages, restored_outages, open_outages, MTTR, availability) and the day's report. Every role reads the same figures, drawn from the registry's entries, today included and live (live and partial true). A day before the site joined the registry has no entries: it is what its approved report says, or awaiting_approval with no figures. Staff also get the list of changes with who made each, when it happened and when it was entered. Default is the last 7 days; at most 92. The assumed and unconfirmed figures are for Coloplus staff only; a customer is never sent them (DECISIONS 085).
//	@Tags			registry
//	@Produce		json
//	@Param			id		path		string	true	"Site id"
//	@Param			from	query		string	false	"First day, 2026-11-20"
//	@Param			to		query		string	false	"Last day, 2026-11-26"
//	@Success		200		{object}	dto.SiteRegistryResponse
//	@Failure		404		{object}	dto.ErrorResponse
//	@Router			/api/v1/sites/{id}/registry [get]
func (a *api) siteRegistry(c *gin.Context) {
	now := time.Now().In(a.loc)
	to, from := now, now.AddDate(0, 0, -6)
	if v := c.Query("to"); v != "" {
		d, err := services.ParseDate(v)
		if err != nil {
			a.fail(c, err)
			return
		}
		to, _ = domain.DayBounds(d, a.loc)
		from = to.AddDate(0, 0, -6)
	}
	if v := c.Query("from"); v != "" {
		d, err := services.ParseDate(v)
		if err != nil {
			a.fail(c, err)
			return
		}
		from, _ = domain.DayBounds(d, a.loc)
	}
	actor := actorFrom(c)
	res, err := a.registry.SiteDays(c.Request.Context(), actor, c.Param("id"), from, to)
	if err != nil {
		a.fail(c, err)
		return
	}
	out := dto.SiteRegistryResponse{Days: make([]dto.RegistryDayDTO, len(res.Days))}
	for i, d := range res.Days {
		day := dto.RegistryDayDTO{
			Date: d.Date.In(a.loc).Format("2006-01-02"), Basis: d.Basis, Live: d.Live, Partial: d.Partial,
			Segments: make([]dto.RegistrySegmentDTO, len(d.Segments)), Hours: make([]dto.RegistryHourDTO, len(d.Hours)),
		}
		for j, s := range d.Segments {
			day.Segments[j] = dto.RegistrySegmentDTO{
				Track: s.Track, Value: s.Value, From: s.From.In(a.loc), To: s.To.In(a.loc), Assumed: s.Assumed,
				Reason: boardReasonDTO(s.Reason), IncidentID: s.IncidentID,
			}
		}
		for j, h := range d.Hours {
			day.Hours[j] = dto.RegistryHourDTO{Hour: h.Hour, Status: h.Status, DownMinutes: h.DownMinutes}
		}
		if d.Totals != nil {
			f := figuresDTO(*d.Totals)
			day.Totals = &f
		}
		if d.Report != nil {
			day.Report = &dto.RegistryReportDTO{ID: d.Report.ID, Status: d.Report.Status, Source: d.Report.Source}
		}
		day.Closed, day.Revision, day.ContinuesNextDay = d.Closed, d.Revision, d.ContinuesNextDay
		day.VerifiedMinutes, day.UnverifiedMinutes = d.VerifiedMinutes, d.UnverifiedMinutes
		if d.RevisedAt != nil {
			at := d.RevisedAt.In(a.loc)
			day.RevisedAt = &at
		}
		if d.CarriedOverFrom != nil {
			day.CarriedOverFrom = d.CarriedOverFrom.In(a.loc).Format("2006-01-02")
		}
		out.Days[i] = day
	}
	if len(res.Events) > 0 {
		reasons, err := a.registry.ReasonIndex(c.Request.Context(), actor)
		if err != nil {
			a.fail(c, err)
			return
		}
		out.Events = make([]dto.RegistryEventDTO, len(res.Events))
		for i, e := range res.Events {
			out.Events[i] = a.registryEventDTO(e, reasons)
		}
	}
	a.respondNamed(c, http.StatusOK, out)
}

// recordRegistryEvent godoc
//
//	@Summary		Record a change on a site
//	@Description	Marks a site UP, DOWN or pending confirmation (value pending_confirmation, no reason: a sign of an outage that is not yet confirmed; it is not down, opens no incident and counts as up until it is confirmed with POST /registry/events/{id}/confirm or cleared with an UP entry; it can only follow UP, and while it is on record a DOWN answers 409), or records the generator or grid changing. A DOWN entry needs a reason from GET /downtime-reasons (and a description when the reason asks for one); it opens the site's incident automatically, tells the people chosen for the site, and can record whether the generator is still running. An UP entry records restoration on that incident. occurred_at defaults to now; further back than the backdating window it is saved as pending_approval and a supervisor has to approve it before it counts. An entry must change the track: marking an UP site UP answers 409. Send a client_key so a retry returns the same entry (200 instead of 201).
//	@Tags			registry
//	@Accept			json
//	@Produce		json
//	@Param			id		path		string						true	"Site id"
//	@Param			body	body		dto.RegistryEventRequest	true	"The change"
//	@Success		201		{object}	dto.RegistryRecordResponse
//	@Failure		400		{object}	dto.ErrorResponse
//	@Failure		409		{object}	dto.ErrorResponse
//	@Router			/api/v1/sites/{id}/registry/events [post]
func (a *api) recordRegistryEvent(c *gin.Context) {
	var req dto.RegistryEventRequest
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	actor := actorFrom(c)
	res, err := a.registry.Record(c.Request.Context(), actor, c.Param("id"), services.RecordInput{
		Track: domain.RegistryTrack(req.Track), Value: req.Value, OccurredAt: req.OccurredAt, ReasonCode: req.ReasonCode,
		Note: req.Note, GeneratorRunning: req.GeneratorRunning, ClientKey: req.ClientKey,
	})
	if err != nil {
		a.fail(c, err)
		return
	}
	status := http.StatusCreated
	if res.Repeated {
		status = http.StatusOK
	}
	a.respondNamed(c, status, a.recordResponse(c, actor, res))
}

func (a *api) recordResponse(c *gin.Context, actor domain.Actor, res services.RecordResult) dto.RegistryRecordResponse {
	reasons, _ := a.registry.ReasonIndex(c.Request.Context(), actor)
	out := dto.RegistryRecordResponse{
		Event: a.registryEventDTO(res.Event, reasons), Incident: registryIncidentRef(res.IncidentID),
		Pending: res.Pending, Repeated: res.Repeated,
	}
	if res.Generator != nil {
		g := a.registryEventDTO(*res.Generator, reasons)
		out.GeneratorEvent = &g
	}
	return out
}

// voidRegistryEvent godoc
//
//	@Summary		Void a registry entry
//	@Description	Takes a mistaken entry out of the record, with a reason; nothing is deleted or edited. The person who made it may void it unless it is older than the backdating window; a supervisor may void any. The incident it opened gets a note asking staff to check and close it.
//	@Tags			registry
//	@Accept			json
//	@Produce		json
//	@Param			id		path		string						true	"Entry id"
//	@Param			body	body		dto.RegistryDecisionRequest	true	"Why"
//	@Success		200		{object}	dto.RegistryEventDTO
//	@Failure		403		{object}	dto.ErrorResponse
//	@Router			/api/v1/registry/events/{id}/void [post]
func (a *api) voidRegistryEvent(c *gin.Context) {
	a.decideRegistry(c, func(ctx *gin.Context, actor domain.Actor, id, reason string) (dto.RegistryEventDTO, error) {
		ev, err := a.registry.Void(ctx.Request.Context(), actor, id, reason)
		return a.registryEventDTO(ev, a.reasonsFor(ctx, actor)), err
	})
}

// rejectRegistryEvent godoc
//
//	@Summary		Reject a late registry entry
//	@Description	Turns a pending_approval entry down; the reason is required. Never the person who made it.
//	@Tags			registry
//	@Accept			json
//	@Produce		json
//	@Param			id		path		string						true	"Entry id"
//	@Param			body	body		dto.RegistryDecisionRequest	true	"Why"
//	@Success		200		{object}	dto.RegistryEventDTO
//	@Router			/api/v1/registry/events/{id}/reject [post]
func (a *api) rejectRegistryEvent(c *gin.Context) {
	a.decideRegistry(c, func(ctx *gin.Context, actor domain.Actor, id, reason string) (dto.RegistryEventDTO, error) {
		ev, err := a.registry.Reject(ctx.Request.Context(), actor, id, reason)
		return a.registryEventDTO(ev, a.reasonsFor(ctx, actor)), err
	})
}

// approveRegistryEvent godoc
//
//	@Summary		Approve a late registry entry
//	@Description	Lets a pending_approval entry count. A DOWN entry then opens its incident and sends its alert; an UP entry records restoration. Never the person who made it, and it has to still fit the record.
//	@Tags			registry
//	@Accept			json
//	@Produce		json
//	@Param			id		path		string						true	"Entry id"
//	@Param			body	body		dto.RegistryDecisionRequest	false	"Optional note"
//	@Success		200		{object}	dto.RegistryRecordResponse
//	@Router			/api/v1/registry/events/{id}/approve [post]
func (a *api) approveRegistryEvent(c *gin.Context) {
	var req dto.RegistryDecisionRequest
	if err := bindOptionalJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	actor := actorFrom(c)
	res, err := a.registry.Approve(c.Request.Context(), actor, c.Param("id"), req.Reason)
	if err != nil {
		a.fail(c, err)
		return
	}
	a.respondNamed(c, http.StatusOK, a.recordResponse(c, actor, res))
}

func (a *api) reasonsFor(c *gin.Context, actor domain.Actor) map[string]domain.DowntimeReason {
	r, _ := a.registry.ReasonIndex(c.Request.Context(), actor)
	return r
}

func (a *api) decideRegistry(c *gin.Context, do func(*gin.Context, domain.Actor, string, string) (dto.RegistryEventDTO, error)) {
	var req dto.RegistryDecisionRequest
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	out, err := do(c, actorFrom(c), c.Param("id"), req.Reason)
	if err != nil {
		a.fail(c, err)
		return
	}
	a.respondNamed(c, http.StatusOK, out)
}

// registryOutages godoc
//
//	@Summary		Outages by day or period
//	@Description	The outage incidents that DOWN entries opened, newest first, for a day or a period (default the last 7 days), for one site or one region or all the person can see. total is the whole count, not the page. Every one is listed; the customer sees status open or restored, the component and the times, and never the owner, severity or notes.
//	@Tags			registry
//	@Produce		json
//	@Param			from	query		string	false	"First day, 2026-11-20"
//	@Param			to		query		string	false	"Last day, 2026-11-26"
//	@Param			site_id	query		string	false	"One site"
//	@Param			status	query		string	false	"open or restored"
//	@Param			region	query		string	false	"One region"
//	@Param			limit	query		int		false	"Page size (default 50, max 200)"
//	@Param			offset	query		int		false	"Offset"
//	@Success		200		{object}	dto.RegistryOutagesResponse
//	@Router			/api/v1/registry/outages [get]
func (a *api) registryOutages(c *gin.Context) {
	in := services.OutageFilterInput{SiteID: c.Query("site_id"), Status: c.Query("status"), Region: strings.TrimSpace(c.Query("region")), Limit: intQuery(c, "limit"), Offset: intQuery(c, "offset")}
	if v := c.Query("from"); v != "" {
		d, err := services.ParseDate(v)
		if err != nil {
			a.fail(c, err)
			return
		}
		in.From, _ = domain.DayBounds(d, a.loc)
	}
	if v := c.Query("to"); v != "" {
		d, err := services.ParseDate(v)
		if err != nil {
			a.fail(c, err)
			return
		}
		_, in.To = domain.DayBounds(d, a.loc)
	}
	actor := actorFrom(c)
	rows, total, err := a.registry.Outages(c.Request.Context(), actor, in)
	if err != nil {
		a.fail(c, err)
		return
	}
	staff := !actor.Can(domain.PermPublishedRead)
	now := time.Now()
	limit, offset := services.Page(in.Limit, in.Offset)
	out := dto.RegistryOutagesResponse{Outages: make([]dto.RegistryOutageDTO, len(rows)), Total: total, Limit: limit, Offset: offset}
	for i, r := range rows {
		end := now
		var restored *time.Time
		if r.RestoredAt != nil {
			t := r.RestoredAt.In(a.loc)
			restored, end = &t, *r.RestoredAt
		}
		status := "open"
		if restored != nil {
			status = "restored"
		}
		row := dto.RegistryOutageDTO{
			IncidentID: r.IncidentID, SiteID: r.SiteID, Category: string(r.Category),
			Status: status, StartedAt: r.StartedAt.In(a.loc), RestoredAt: restored,
			DurationMinutes: int(end.Sub(r.StartedAt) / time.Minute), Reason: boardReasonDTO(r.Reason),
		}
		if staff {
			row.Incident = registryIncidentRef(r.IncidentID)
			row.Severity, row.Status, row.OwnerID = string(r.Severity), string(r.Status), r.OwnerID
		}
		out.Outages[i] = row
	}
	a.respondNamed(c, http.StatusOK, out)
}

// registrySummary godoc
//
//	@Summary		Registry summary for a range of days, today included
//	@Description	The registry's days added up across the sites the person can see (one region or one site if asked), for the Past reports view: a series per day (and, for a range of up to 31 days, per hour), the totals for the range and the sites with the most downtime. Today is included as a day still going (live and partial: figures up to the current minute); every role reads the same figures, the same as a site's day view. Only sites on the registry are counted, and each one only from its registry start date; a day with no such site has sites 0 and a null availability, a gap and not a zero. availability_percent is weighted by site-minutes: 100 x (minutes counted - minutes down) / minutes counted. A day's outages count an outage on every day it touches (restored_outages ended inside the day, open_outages were still down at its end); totals.outages counts each outage once (by incident). totals.mttr_minutes is the mean whole duration, DOWN entry to UP entry, of the outages restored inside the range; an outage still down is not restored and is left out of it, so one restored outage makes MTTR equal to that outage's time down. generator_hours needs registry.detail. At most 92 days, sites are read 200 at a time.
//	@Tags			registry
//	@Produce		json
//	@Param			from	query		string	true	"First day, 2026-11-01"
//	@Param			to		query		string	true	"Last day, 2026-11-30 (today at the latest)"
//	@Param			region	query		string	false	"One region"
//	@Param			site_id	query		string	false	"One site"
//	@Param			site_ids	query		string	false	"Several sites, separated by commas (at most 50); with site_id, both count"
//	@Param			limit	query		int		false	"Sites to list by most downtime (default 10, max 50)"
//	@Success		200		{object}	dto.RegistryRangeSummaryResponse
//	@Failure		400		{object}	dto.ErrorResponse
//	@Failure		404		{object}	dto.ErrorResponse
//	@Router			/api/v1/registry/summary [get]
func (a *api) registrySummary(c *gin.Context) {
	in := services.SummaryInput{Region: strings.TrimSpace(c.Query("region")), SiteIDs: siteIDsFromQuery(c)}
	for _, p := range []struct {
		key string
		dst *time.Time
	}{{"from", &in.From}, {"to", &in.To}} {
		v := c.Query(p.key)
		if v == "" {
			a.fail(c, fmt.Errorf("%w: give the first and last day (from and to)", apperrors.ErrInvalidInput))
			return
		}
		d, err := services.ParseDate(v)
		if err != nil {
			a.fail(c, err)
			return
		}
		*p.dst, _ = domain.DayBounds(d, a.loc)
	}
	if v := c.Query("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 {
			a.fail(c, fmt.Errorf("%w: limit must be a whole number from 1 to 50", apperrors.ErrInvalidInput))
			return
		}
		in.Sites = n
	}
	res, err := a.registry.Summary(c.Request.Context(), actorFrom(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	out := dto.RegistryRangeSummaryResponse{
		From: res.From.In(a.loc).Format("2006-01-02"), To: res.To.In(a.loc).Format("2006-01-02"),
		SitesInScope: res.SitesInScope, Days: make([]dto.RegistryRangeDayDTO, len(res.Days)),
		TopSites: make([]dto.RegistryRangeSiteDTO, len(res.TopSites)), TopSitesCapped: res.TopSitesCapped,
		Totals: dto.RegistryRangeTotalsDTO{
			AvailabilityPercent: res.Totals.AvailabilityPercent, DowntimeMinutes: res.Totals.DowntimeMinutes,
			Outages: res.Totals.Outages, RestoredOutages: res.Totals.RestoredOutages, OpenOutages: res.Totals.OpenOutages,
			MttrMinutes: res.Totals.MTTRMinutes, AssumedMinutes: res.Totals.AssumedMinutes,
			Sites: res.Totals.Sites, Days: res.Totals.Days, SiteDays: res.Totals.SiteDays,
		},
	}
	for i, d := range res.Days {
		out.Days[i] = dto.RegistryRangeDayDTO{
			Date: d.Date.In(a.loc).Format("2006-01-02"), Sites: d.Sites, DowntimeMinutes: d.DowntimeMinutes, Outages: d.Outages,
			RestoredOutages: d.RestoredOutages, OpenOutages: d.OpenOutages, Live: d.Live, Partial: d.Partial,
			AvailabilityPercent: d.AvailabilityPercent, AssumedMinutes: d.AssumedMinutes, ClosedSites: d.ClosedSites,
			ClosingSites: d.ClosingSites, CarriedOverSites: d.CarriedOverSites, GeneratorHours: d.GeneratorHours,
		}
	}
	out.Hours = make([]dto.RegistryRangeHourDTO, len(res.Hours))
	for i, h := range res.Hours {
		out.Hours[i] = dto.RegistryRangeHourDTO{
			At: h.At, Sites: h.Sites, DowntimeMinutes: h.DowntimeMinutes,
			AvailabilityPercent: h.AvailabilityPercent, Partial: h.Partial,
		}
	}
	for i, r := range res.TopSites {
		out.TopSites[i] = dto.RegistryRangeSiteDTO{
			SiteID: r.Site.ID, SiteName: r.Site.Name, Region: r.Site.Region, AvailabilityPercent: r.AvailabilityPercent,
			DowntimeMinutes: r.DowntimeMinutes, Outages: r.Outages, SiteDays: r.SiteDays,
		}
	}
	a.respondNamed(c, http.StatusOK, out)
}

func operationsDTO(v services.OperationsView) dto.SiteOperationsDTO {
	out := dto.SiteOperationsDTO{
		ConsumptionLPH: v.ConsumptionLPH, TankCapacityLitres: v.TankCapacityLitres,
		FuelThresholdLitres: v.FuelThresholdLitres,
	}
	if v.RegistryStartedOn != nil {
		d := v.RegistryStartedOn.Format("2006-01-02")
		out.RegistryStartedOn = &d
	}
	return out
}

// siteOperations godoc
//
//	@Summary		A site's operating values
//	@Description	Fuel use in litres per hour and tank size (from the site), the low-fuel threshold, and the first day the site's reports come from the registry. For Coloplus staff.
//	@Tags			registry
//	@Produce		json
//	@Param			id	path		string	true	"Site id"
//	@Success		200	{object}	dto.SiteOperationsDTO
//	@Router			/api/v1/sites/{id}/operations [get]
func (a *api) siteOperations(c *gin.Context) {
	v, err := a.registry.Operations(c.Request.Context(), actorFrom(c), c.Param("id"))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, operationsDTO(v))
}

// saveSiteOperations godoc
//
//	@Summary		Set a site's operating values
//	@Description	Replaces all four values; a null clears one. For supervisors on their own sites and administrators. The threshold cannot exceed the tank. The kW ranges (`/power-ranges`) are set separately and are what a site needs to go live (DECISIONS 101). Recorded in the audit log.
//	@Tags			registry
//	@Accept			json
//	@Produce		json
//	@Param			id		path		string					true	"Site id"
//	@Param			body	body		dto.SiteOperationsDTO	true	"Values"
//	@Success		200		{object}	dto.SiteOperationsDTO
//	@Router			/api/v1/sites/{id}/operations [put]
func (a *api) saveSiteOperations(c *gin.Context) {
	var req dto.SiteOperationsDTO
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	in := services.OperationsView{
		ConsumptionLPH: req.ConsumptionLPH, TankCapacityLitres: req.TankCapacityLitres,
		FuelThresholdLitres: req.FuelThresholdLitres,
	}
	if req.RegistryStartedOn != nil && *req.RegistryStartedOn != "" {
		d, err := services.ParseDate(*req.RegistryStartedOn)
		if err != nil {
			a.fail(c, err)
			return
		}
		in.RegistryStartedOn = &d
	}
	v, err := a.registry.SaveOperations(c.Request.Context(), actorFrom(c), c.Param("id"), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, operationsDTO(v))
}

func fuelSettingsDTO(v services.FuelSettingsView) dto.FuelSettingsDTO {
	return dto.FuelSettingsDTO{
		ConsumptionLPH: v.ConsumptionLPH, TankCapacityLitres: v.TankCapacityLitres, FuelThresholdLitres: v.FuelThresholdLitres,
	}
}

// siteFuelSettings godoc
//
//	@Summary		A site's fuel settings
//	@Description	The agreed litres per running hour, the tank size and the low-diesel threshold. For whoever may set them (fuel.configure or sites.configure).
//	@Tags			fuel
//	@Produce		json
//	@Param			id	path		string	true	"Site id"
//	@Success		200	{object}	dto.FuelSettingsDTO
//	@Router			/api/v1/sites/{id}/fuel-settings [get]
func (a *api) siteFuelSettings(c *gin.Context) {
	v, err := a.registry.FuelSettings(c.Request.Context(), actorFrom(c), c.Param("id"))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, fuelSettingsDTO(v))
}

// saveSiteFuelSettings godoc
//
//	@Summary		Set a site's fuel settings
//	@Description	Replaces the litres per running hour, the tank size and the low-diesel threshold together (null clears one) and touches none of the site's other operating values (registry start date). For the Diesel Manager (fuel.configure) and for anyone who may configure sites. The threshold cannot be more than the tank. Recorded in the audit log. The tank's current level is not a setting: record a tank reading with POST /sites/{id}/fuel.
//	@Tags			fuel
//	@Accept			json
//	@Produce		json
//	@Param			id		path		string				true	"Site id"
//	@Param			body	body		dto.FuelSettingsDTO	true	"Settings"
//	@Success		200		{object}	dto.FuelSettingsDTO
//	@Router			/api/v1/sites/{id}/fuel-settings [put]
func (a *api) saveSiteFuelSettings(c *gin.Context) {
	var req dto.FuelSettingsDTO
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	v, err := a.registry.SaveFuelSettings(c.Request.Context(), actorFrom(c), c.Param("id"), services.FuelSettingsView{
		ConsumptionLPH: req.ConsumptionLPH, TankCapacityLitres: req.TankCapacityLitres, FuelThresholdLitres: req.FuelThresholdLitres,
	})
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, fuelSettingsDTO(v))
}

func alertRuleDTO(v services.AlertRuleView) dto.AlertRuleDTO {
	out := dto.AlertRuleDTO{
		Kind: string(v.Rule.Kind), Mode: string(v.Rule.Mode), UserIDs: v.Rule.UserIDs, RoleIDs: v.Rule.RoleIDs, IsDefault: v.IsDefault,
		Resolved: make([]dto.AlertPersonDTO, len(v.Resolved)), Candidates: make([]dto.AlertPersonDTO, len(v.Candidates)),
		RoleChoices: make([]dto.AlertRoleDTO, len(v.RoleChoices)),
	}
	for i, r := range v.RoleChoices {
		out.RoleChoices[i] = dto.AlertRoleDTO{ID: r.ID, Name: r.Name}
	}
	if out.RoleIDs == nil {
		out.RoleIDs = []string{}
	}
	for i, u := range v.Candidates {
		out.Candidates[i] = dto.AlertPersonDTO{ID: u.ID, Name: u.FullName, Role: string(u.Role), RoleName: u.RoleName}
	}
	if out.UserIDs == nil {
		out.UserIDs = []string{}
	}
	for i, u := range v.Resolved {
		out.Resolved[i] = dto.AlertPersonDTO{ID: u.ID, Name: u.FullName, Role: string(u.Role), RoleName: u.RoleName}
	}
	return out
}

// alertRule godoc
//
//	@Summary		Who is told about a kind of site alert
//	@Description	kind is site_down, site_up or fuel_low. mode is supervisors, supervisors_and_reporters, selected (chosen people by name, any of them who can see the site, customers included) or roles (everyone holding one of the chosen role_ids who can see the site; role_choices lists them). A site nobody has configured uses the default (is_default true): supervisors for site_down and site_up, supervisors and reporters for fuel_low. resolved lists the people it comes to today.
//	@Tags			registry
//	@Produce		json
//	@Param			id		path		string	true	"Site id"
//	@Param			kind	path		string	true	"site_down, site_up or fuel_low"
//	@Success		200		{object}	dto.AlertRuleDTO
//	@Router			/api/v1/sites/{id}/alert-recipients/{kind} [get]
func (a *api) alertRule(c *gin.Context) {
	v, err := a.registry.AlertRule(c.Request.Context(), actorFrom(c), c.Param("id"), domain.AlertKind(c.Param("kind")))
	if err != nil {
		a.fail(c, err)
		return
	}
	a.respondNamed(c, http.StatusOK, alertRuleDTO(v))
}

// saveAlertRule godoc
//
//	@Summary		Choose who is told about a kind of site alert
//	@Description	For supervisors on the site and administrators. Each site and each kind is independent. With mode selected, user_ids must be Coloplus staff assigned to the site. Recorded in the audit log.
//	@Tags			registry
//	@Accept			json
//	@Produce		json
//	@Param			id		path		string					true	"Site id"
//	@Param			kind	path		string					true	"site_down, site_up or fuel_low"
//	@Param			body	body		dto.AlertRuleRequest	true	"Who"
//	@Success		200		{object}	dto.AlertRuleDTO
//	@Router			/api/v1/sites/{id}/alert-recipients/{kind} [put]
func (a *api) saveAlertRule(c *gin.Context) {
	var req dto.AlertRuleRequest
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	v, err := a.registry.SaveAlertRule(c.Request.Context(), actorFrom(c), c.Param("id"), domain.AlertRule{
		Kind: domain.AlertKind(c.Param("kind")), Mode: domain.AlertMode(req.Mode), UserIDs: req.UserIDs, RoleIDs: req.RoleIDs,
	})
	if err != nil {
		a.fail(c, err)
		return
	}
	a.respondNamed(c, http.StatusOK, alertRuleDTO(v))
}

// listApprovals godoc
//
//	@Summary		Everything waiting for the person's decision
//	@Description	One list of every second-person decision the person may make, oldest first: submitted daily reports, report corrections, late registry entries, restorations to confirm and planned maintenance requests. Each kind appears only to people who may decide it, within their sites. The list decides nothing; each item is decided through its own kind's endpoint (see ApprovalItemDTO). can_decide is false for something the person made themselves.
//	@Tags			registry
//	@Produce		json
//	@Param			kind	query		string	false	"daily_report, report_correction, registry_entry, restoration or maintenance"
//	@Param			site_id	query		string	false	"One site"
//	@Success		200		{object}	dto.ApprovalsResponse
//	@Router			/api/v1/approvals [get]
func (a *api) listApprovals(c *gin.Context) {
	items, err := a.approvals.Inbox(c.Request.Context(), actorFrom(c), c.Query("kind"), c.Query("site_id"))
	if err != nil {
		a.fail(c, err)
		return
	}
	out := dto.ApprovalsResponse{Items: make([]dto.ApprovalItemDTO, len(items)), Total: len(items)}
	for i, it := range items {
		out.Items[i] = dto.ApprovalItemDTO{
			Kind: it.Kind, ID: it.ID, SiteID: it.SiteID, Title: it.Title, Detail: it.Detail, By: it.By,
			At: it.At.In(a.loc), CanDecide: it.CanDecide,
		}
	}
	a.respondNamed(c, http.StatusOK, out)
}

// allDowntimeReasons godoc
//
//	@Summary		Every downtime reason, retired ones included
//	@Description	For the administrator who keeps the list in Settings.
//	@Tags			registry
//	@Produce		json
//	@Success		200	{array}	dto.DowntimeReasonDTO
//	@Router			/api/v1/downtime-reasons/all [get]
func (a *api) allDowntimeReasons(c *gin.Context) {
	list, err := a.registry.AllReasons(c.Request.Context(), actorFrom(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	out := make([]dto.DowntimeReasonDTO, len(list))
	for i, r := range list {
		out[i] = a.reasonDTO(r)
	}
	c.JSON(http.StatusOK, out)
}

// createDowntimeReason godoc
//
//	@Summary		Add a downtime reason
//	@Description	Administrators only. The code is made from the component and label; the incident category is where the incident for a DOWN with this reason is filed.
//	@Tags			registry
//	@Accept			json
//	@Produce		json
//	@Param			body	body		dto.DowntimeReasonRequest	true	"Reason"
//	@Success		201		{object}	dto.DowntimeReasonDTO
//	@Router			/api/v1/downtime-reasons [post]
func (a *api) createDowntimeReason(c *gin.Context) {
	var req dto.DowntimeReasonRequest
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	r, err := a.registry.SaveReason(c.Request.Context(), actorFrom(c), services.ReasonInput{
		Component: req.Component, Subgroup: req.Subgroup, Label: req.Label, NeedsNote: req.NeedsNote,
		IncidentCategory: domain.IncidentCategory(req.IncidentCategory),
	}, true)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, a.reasonDTO(r))
}

// updateDowntimeReason godoc
//
//	@Summary		Change or retire a downtime reason
//	@Description	Administrators only. Changes the label, whether a description is required and whether the reason is offered. Retiring one never changes the entries that used it.
//	@Tags			registry
//	@Accept			json
//	@Produce		json
//	@Param			code	path		string						true	"Reason code"
//	@Param			body	body		dto.DowntimeReasonPatch		true	"Changes"
//	@Success		200		{object}	dto.DowntimeReasonDTO
//	@Router			/api/v1/downtime-reasons/{code} [patch]
func (a *api) updateDowntimeReason(c *gin.Context) {
	var req dto.DowntimeReasonPatch
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	r, err := a.registry.SaveReason(c.Request.Context(), actorFrom(c), services.ReasonInput{
		Code: c.Param("code"), Label: req.Label, NeedsNote: req.NeedsNote, Active: req.Active,
	}, false)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, a.reasonDTO(r))
}

// siteIDsFromQuery reads site_id and site_ids (comma separated) into one list.
func siteIDsFromQuery(c *gin.Context) []string {
	var ids []string
	if v := strings.TrimSpace(c.Query("site_id")); v != "" {
		ids = append(ids, v)
	}
	if v := c.Query("site_ids"); v != "" {
		ids = append(ids, strings.Split(v, ",")...)
	}
	return ids
}

func powerRangesDTO(v services.PowerProfileView, tz string) dto.PowerRangesDTO {
	out := dto.PowerRangesDTO{
		Timezone: tz, Complete: v.Complete, ReadingIntervalMinutes: int(v.Interval / time.Minute),
		Periods: make([]dto.PowerRangeDTO, len(v.Periods)),
	}
	for _, o := range domain.PowerIntervals {
		out.ReadingIntervalOptions = append(out.ReadingIntervalOptions, int(o/time.Minute))
	}
	for i, p := range v.Periods {
		out.Periods[i] = dto.PowerRangeDTO{
			Period: string(p.Period), Label: p.Label, StartHour: p.StartHour, EndHour: p.EndHour, Hours: p.Hours,
			MinKW: p.MinKW, MaxKW: p.MaxKW, MinAmps: p.MinAmps, MaxAmps: p.MaxAmps,
		}
	}
	return out
}

// sitePowerRanges godoc
//
//	@Summary		A site's kW ranges for the five operating periods
//	@Description	Overnight 00:00-07:00, Ramp-up 07:00-11:00, Peak 11:00-17:00, Traffic 17:00-21:00 and Cooldown 21:00-24:00 (Africa/Lagos), each with the minimum and maximum kW the site owner set and the amps worked out from them. The periods and hours are fixed by the system. A site needs all five before it can go live (DECISIONS 101). Also says how often a reading is made (reading_interval_minutes, one of reading_interval_options): a setting of the system, not of the site. For Coloplus staff.
//	@Tags			registry
//	@Produce		json
//	@Param			id	path		string	true	"Site id"
//	@Success		200	{object}	dto.PowerRangesDTO
//	@Router			/api/v1/sites/{id}/power-ranges [get]
func (a *api) sitePowerRanges(c *gin.Context) {
	v, err := a.registry.PowerProfile(c.Request.Context(), actorFrom(c), c.Param("id"))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, powerRangesDTO(v, a.loc.String()))
}

// saveSitePowerRanges godoc
//
//	@Summary		Set a site's kW ranges
//	@Description	Replaces all five ranges; every period is required, with 0 <= min_kw <= max_kw <= 1000. Only the kW values can be set: the period names, hours and the amps conversion are not editable, and amps are never entered. For supervisors on their own sites and administrators. Recorded in the audit log.
//	@Tags			registry
//	@Accept			json
//	@Produce		json
//	@Param			id		path		string					true	"Site id"
//	@Param			body	body		dto.PowerRangesRequest	true	"The five ranges"
//	@Success		200		{object}	dto.PowerRangesDTO
//	@Failure		400		{object}	dto.ErrorResponse
//	@Router			/api/v1/sites/{id}/power-ranges [put]
func (a *api) saveSitePowerRanges(c *gin.Context) {
	var req dto.PowerRangesRequest
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	bands := make([]domain.PowerBand, 0, len(req.Periods))
	for _, p := range req.Periods {
		if p.MinKW == nil || p.MaxKW == nil {
			a.fail(c, fmt.Errorf("%w: %s: set both the minimum and the maximum kW", apperrors.ErrInvalidInput, p.Period))
			return
		}
		bands = append(bands, domain.PowerBand{Period: domain.OperatingPeriod(p.Period), MinKW: *p.MinKW, MaxKW: *p.MaxKW})
	}
	v, err := a.registry.SavePowerProfile(c.Request.Context(), actorFrom(c), c.Param("id"), bands)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, powerRangesDTO(v, a.loc.String()))
}

// sitePower godoc
//
//	@Summary		A day of kW readings, with the day's totals
//	@Description	Every reading of the local day with its period, kW, amps (kW x 1000 / 48) and kWh (kW x the minutes the site was up / 60), and the day's total kWh (the sum of the readings' own kWh) and highest amps. How often a reading is made is one setting of the system: every 15 minutes (96 a day), every hour (24) or once a day (1, period "day", the average of the day's hours); each reading says its interval_minutes. A slot the site was down for all of has no reading. The readings are generated, never metered (source says so). expected_readings counts the finished slots the site was up for, so today it is the slots so far, not the whole day. A day still in progress, or with readings missing, has complete false and is not a finished day. Needs registry.detail.
//	@Tags			registry
//	@Produce		json
//	@Param			id		path		string	true	"Site id"
//	@Param			date	query		string	true	"Local day, 2026-12-20"
//	@Success		200		{object}	dto.PowerDayDTO
//	@Router			/api/v1/sites/{id}/power [get]
func (a *api) sitePower(c *gin.Context) {
	date, err := services.ParseDate(c.Query("date"))
	if err != nil {
		a.fail(c, err)
		return
	}
	v, err := a.registry.PowerDay(c.Request.Context(), actorFrom(c), c.Param("id"), date)
	if err != nil {
		a.fail(c, err)
		return
	}
	out := dto.PowerDayDTO{
		Date: date.Format("2006-01-02"),
		Summary: dto.PowerDaySummaryDTO{
			IntervalMinutes: int(v.Summary.Interval / time.Minute),
			Readings:        v.Summary.Readings, Expected: v.Summary.Expected, TotalKWh: v.Summary.KWh,
			MaxAmps: v.Summary.MaxAmps, Complete: v.Summary.Complete,
		},
		Readings: make([]dto.PowerReadingDTO, len(v.Readings)),
	}
	for i, r := range v.Readings {
		out.Readings[i] = dto.PowerReadingDTO{
			At: r.At.In(a.loc), IntervalMinutes: int(r.Interval / time.Minute), UpMinutes: r.UpMinutes, Period: string(r.Period),
			PeriodLabel: domain.PeriodLabel(r.Period), KW: r.KW, Amps: r.Amps, KWh: r.KWh, Source: r.Source,
		}
	}
	c.JSON(http.StatusOK, out)
}
