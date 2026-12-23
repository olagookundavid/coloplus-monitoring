package httpapi

import (
	"net/http"
	"time"

	"coloplus-backend/internal/domain"
	"coloplus-backend/internal/dto"
	"coloplus-backend/internal/services"

	"github.com/gin-gonic/gin"
)

func (a *api) checkinDTO(c domain.Checkin) dto.CheckinDTO {
	out := dto.CheckinDTO{
		ID: c.ID, SiteID: c.SiteID, CoversFrom: c.CoversFrom.In(a.loc), CoversTo: c.CoversTo.In(a.loc),
		EnteredAt: c.EnteredAt.In(a.loc), EnteredBy: c.EnteredBy, Note: c.Note, Live: c.Live(), Clamped: c.Clamped,
		State: string(c.State), VoidedBy: c.VoidedBy, VoidReason: c.VoidReason,
	}
	if c.VoidedAt != nil {
		t := c.VoidedAt.In(a.loc)
		out.VoidedAt = &t
	}
	return out
}

func complianceDTO(f domain.ComplianceFigures) dto.ComplianceFiguresDTO {
	return dto.ComplianceFiguresDTO{
		EligibleMinutes: f.EligibleMinutes, VerifiedMinutes: f.VerifiedMinutes, UnverifiedMinutes: f.UnverifiedMinutes,
		ExpectedUpdates: f.Expected, ActualUpdates: f.Actual, LateUpdates: f.Late, MissedUpdates: f.Missed, DownSlots: f.Down,
		MissingUpdates: f.Missing(), CompliancePercent: f.CompliancePercent, VerifiedPercent: f.VerifiedPercent,
	}
}

// recordCheckin godoc
//
//	@Summary		Say a site was up until now (a check-in)
//	@Description	Attests that the site was up from where it was last tracked until `to` (now when left out), however long that is: there is no fixed interval. That time becomes verified; time nobody attested still reads UP but is unverified. Downtime inside the span goes in `outages` (each with its cause, each inside the span) and is recorded as an ordinary past outage in the same transaction, with every rule of one (the backdating window, closed months, no overlap): nothing is half recorded. The site has to be UP at `to`, `to` cannot be earlier than where the last check-in ended (409) nor in the future, and one check-in attests at most 48 hours (`clamped` says the start was cut). The first check-in of a site starts at the beginning of that local day. Coloplus staff only: a customer is answered 403 (DECISIONS 106). Send a client_key so a retry returns the same check-in (200 instead of 201).
//	@Tags			registry
//	@Accept			json
//	@Produce		json
//	@Param			id		path		string				true	"Site id"
//	@Param			body	body		dto.CheckinRequest	true	"The check-in"
//	@Success		201		{object}	dto.CheckinResponse
//	@Failure		400		{object}	dto.ErrorResponse
//	@Failure		403		{object}	dto.ErrorResponse
//	@Failure		409		{object}	dto.ErrorResponse
//	@Router			/api/v1/sites/{id}/registry/check-in [post]
func (a *api) recordCheckin(c *gin.Context) {
	var req dto.CheckinRequest
	if err := bindOptionalJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	in := services.CheckinInput{To: req.To, Note: req.Note, ClientKey: req.ClientKey}
	for _, o := range req.Outages {
		in.Outages = append(in.Outages, services.PastOutageInput{From: o.From, To: o.To, ReasonCode: o.ReasonCode, Note: o.Note})
	}
	actor := actorFrom(c)
	res, err := a.registry.RecordCheckin(c.Request.Context(), actor, c.Param("id"), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	reasons := a.reasonsFor(c, actor)
	out := dto.CheckinResponse{Checkin: a.checkinDTO(res.Checkin), Outages: make([]dto.PastOutageResponse, len(res.Outages)), Repeated: res.Repeated}
	for i, o := range res.Outages {
		out.Outages[i] = dto.PastOutageResponse{
			Down: a.registryEventDTO(o.Down, reasons), Up: a.registryEventDTO(o.Up, reasons),
			Incident: registryIncidentRef(o.IncidentID), Pending: o.Pending, Repeated: o.Repeated,
		}
	}
	status := http.StatusCreated
	if res.Repeated {
		status = http.StatusOK
	}
	a.respondNamed(c, status, out)
}

// voidCheckin godoc
//
//	@Summary		Void a check-in
//	@Description	Withdraws a mistaken check-in, with a reason; nothing is deleted or edited. The time it covered goes back to unverified. The downtime entered with it is voided separately, as any entry is. The person who made it may void it; a supervisor may void any. Coloplus staff only.
//	@Tags			registry
//	@Accept			json
//	@Produce		json
//	@Param			id		path		string						true	"Check-in id"
//	@Param			body	body		dto.RegistryDecisionRequest	true	"Why"
//	@Success		200		{object}	dto.CheckinDTO
//	@Failure		403		{object}	dto.ErrorResponse
//	@Router			/api/v1/registry/check-ins/{id}/void [post]
func (a *api) voidCheckin(c *gin.Context) {
	var req dto.RegistryDecisionRequest
	if err := bindOptionalJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	ci, err := a.registry.VoidCheckin(c.Request.Context(), actorFrom(c), c.Param("id"), req.Reason)
	if err != nil {
		a.fail(c, err)
		return
	}
	a.respondNamed(c, http.StatusOK, a.checkinDTO(ci))
}

// dayRange reads from and to (days) from the query, defaulting to the last 7 days.
func (a *api) dayRange(c *gin.Context) (from, to time.Time, ok bool) {
	now := time.Now().In(a.loc)
	to, from = now, now.AddDate(0, 0, -6)
	if v := c.Query("to"); v != "" {
		d, err := services.ParseDate(v)
		if err != nil {
			a.fail(c, err)
			return from, to, false
		}
		to, _ = domain.DayBounds(d, a.loc)
		from = to.AddDate(0, 0, -6)
	}
	if v := c.Query("from"); v != "" {
		d, err := services.ParseDate(v)
		if err != nil {
			a.fail(c, err)
			return from, to, false
		}
		from, _ = domain.DayBounds(d, a.loc)
	}
	return from, to, true
}

// siteCheckins godoc
//
//	@Summary		A site's check-ins and where it is tracked to
//	@Description	The check-ins whose span reaches into the days asked for (default the last 7, at most 92), newest first, voided ones included. `tracked_until` is where the last check-in ended and `due_at` when the next update is due under the longest acceptable gap (`gap_minutes`, a setting of the system). Coloplus staff only.
//	@Tags			registry
//	@Produce		json
//	@Param			id		path		string	true	"Site id"
//	@Param			from	query		string	false	"First day, 2026-12-16"
//	@Param			to		query		string	false	"Last day, 2026-12-22"
//	@Success		200		{object}	dto.SiteCheckinsResponse
//	@Failure		403		{object}	dto.ErrorResponse
//	@Router			/api/v1/sites/{id}/registry/check-ins [get]
func (a *api) siteCheckins(c *gin.Context) {
	from, to, ok := a.dayRange(c)
	if !ok {
		return
	}
	res, err := a.registry.SiteCheckins(c.Request.Context(), actorFrom(c), c.Param("id"), from, to)
	if err != nil {
		a.fail(c, err)
		return
	}
	out := dto.SiteCheckinsResponse{Checkins: make([]dto.CheckinDTO, len(res.Checkins)), GapMinutes: int(res.Gap / time.Minute)}
	for i, ci := range res.Checkins {
		out.Checkins[i] = a.checkinDTO(ci)
	}
	if res.TrackedUntil != nil {
		t, d := res.TrackedUntil.In(a.loc), res.DueAt.In(a.loc)
		out.TrackedUntil, out.DueAt = &t, &d
	}
	a.respondNamed(c, http.StatusOK, out)
}

// registryCompliance godoc
//
//	@Summary		How well the sites are tracked (reporting compliance)
//	@Description	Per site and for the portfolio, from each site's registry start day: verified minutes (covered by a check-in or a reported outage) against eligible minutes, and the expected updates, counted in slots of the longest acceptable gap (`gap_minutes`) from midnight, split into actual (updated during the slot, as it happened), late (reported after the fact the same day) and missed (a later day, or never); a slot the site was down for throughout is not expected and is counted in `down_slots` instead. `compliance_percent` is actual over expected. Figures are summed from minutes and counts, never averaged from percentages. Days are listed for a range of up to 31 days. Default is the last 7 days; at most 92. Needs registry.compliance; Coloplus staff only, a customer is answered 403 (DECISIONS 106).
//	@Tags			registry
//	@Produce		json
//	@Param			from	query		string	false	"First day, 2026-12-16"
//	@Param			to		query		string	false	"Last day, 2026-12-22"
//	@Param			region	query		string	false	"One region"
//	@Param			site_id	query		string	false	"One site"
//	@Success		200		{object}	dto.ComplianceResponse
//	@Failure		403		{object}	dto.ErrorResponse
//	@Router			/api/v1/registry/compliance [get]
func (a *api) registryCompliance(c *gin.Context) {
	from, to, ok := a.dayRange(c)
	if !ok {
		return
	}
	res, err := a.registry.Compliance(c.Request.Context(), actorFrom(c), services.ComplianceInput{
		From: from, To: to, Region: c.Query("region"), SiteID: c.Query("site_id"),
	})
	if err != nil {
		a.fail(c, err)
		return
	}
	out := dto.ComplianceResponse{
		From: res.From.In(a.loc).Format("2006-01-02"), To: res.To.In(a.loc).Format("2006-01-02"),
		GapMinutes: int(res.Gap / time.Minute), Totals: complianceDTO(res.Totals), Sites: make([]dto.SiteComplianceDTO, len(res.Sites)),
	}
	for i, s := range res.Sites {
		row := dto.SiteComplianceDTO{
			SiteID: s.Site.ID, SiteName: s.Site.Name, TenantID: s.Site.TenantID, State: s.Site.State,
			Totals: complianceDTO(s.Totals), Days: make([]dto.ComplianceDayDTO, len(s.Days)),
		}
		if s.TrackedUntil != nil {
			t := s.TrackedUntil.In(a.loc)
			row.TrackedUntil = &t
		}
		for j, d := range s.Days {
			row.Days[j] = dto.ComplianceDayDTO{Date: d.Date.In(a.loc).Format("2006-01-02"), Figures: complianceDTO(d.Figures)}
		}
		out.Sites[i] = row
	}
	a.respondNamed(c, http.StatusOK, out)
}
