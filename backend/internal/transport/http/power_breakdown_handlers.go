package httpapi

import (
	"fmt"
	"strconv"
	"strings"
	"time"

	"coloplus-backend/internal/dto"
	"coloplus-backend/internal/services"

	"github.com/gin-gonic/gin"
)

func powerBreakdownLineDTO(l services.PowerBreakdownLine, loc *time.Location) dto.PowerBreakdownLineDTO {
	return dto.PowerBreakdownLineDTO{
		From: l.From.In(loc), To: l.To.In(loc), KWh: l.KWh, AvgKW: l.AvgKW, MaxKW: l.MaxKW, AvgAmps: l.AvgAmps, MaxAmps: l.MaxAmps,
		UpMinutes: l.UpMinutes, Readings: l.Readings, ExpectedReadings: l.ExpectedReadings, Complete: l.Complete, LeftOutReadings: l.LeftOutReadings,
	}
}

func powerDateString(t time.Time) string { return t.Format("2006-01-02") }

// sitePowerBreakdown godoc
//
//	@Summary		A power consumption report, broken down by interval
//	@Description	The site's kW readings grouped into a chosen interval -- every 15 minutes, hour, day, week (Monday to Sunday) or calendar month -- with the current (amps) beside the energy (kWh) on every line and the total. Leave out every and the finest grouping that fits the range is picked for you (the response says which). options lists every grouping with its own day limit and whether it is greyed out for being finer than readings are made. A line with no readings has null figures, never 0. complete is false for a line (or the total) still going or missing readings; left_out_readings counts readings made when the system read less often than this grouping, which could not be counted in it. Needs registry.detail; the readings are generated, shown as plain readings.
//	@Tags			registry
//	@Produce		json
//	@Param			id		path		string	true	"Site id"
//	@Param			from	query		string	true	"First day, 2026-12-01"
//	@Param			to		query		string	true	"Last day (not in the future)"
//	@Param			every	query		string	false	"15m, 1h, 1d, 1w or 1mo; left out picks the finest that fits"
//	@Success		200		{object}	dto.PowerBreakdownDTO
//	@Failure		400		{object}	dto.ErrorResponse
//	@Failure		403		{object}	dto.ErrorResponse
//	@Router			/api/v1/sites/{id}/power/breakdown [get]
func (a *api) sitePowerBreakdown(c *gin.Context) {
	in, err := parsePowerBreakdownQuery(c, c.Param("id"))
	if err != nil {
		a.fail(c, err)
		return
	}
	v, err := a.registry.PowerBreakdown(c.Request.Context(), actorFrom(c), c.Param("id"), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(200, buildPowerBreakdownDTO(v, a.loc))
}

func parsePowerBreakdownQuery(c *gin.Context, _ string) (services.PowerBreakdownInput, error) {
	in := services.PowerBreakdownInput{Every: strings.TrimSpace(c.Query("every"))}
	var err error
	if in.From, err = services.ParseDate(c.Query("from")); err != nil {
		return in, err
	}
	if in.To, err = services.ParseDate(c.Query("to")); err != nil {
		return in, err
	}
	return in, nil
}

func buildPowerBreakdownDTO(v services.PowerBreakdownView, loc *time.Location) dto.PowerBreakdownDTO {
	options := make([]dto.PowerBreakdownOptionDTO, len(v.Options))
	for i, o := range v.Options {
		options[i] = dto.PowerBreakdownOptionDTO{Every: o.Every, Label: o.Label, MaxDays: o.MaxDays, Available: o.Available}
	}
	lines := make([]dto.PowerBreakdownLineDTO, len(v.Lines))
	for i, l := range v.Lines {
		lines[i] = powerBreakdownLineDTO(l, loc)
	}
	return dto.PowerBreakdownDTO{
		SiteID: v.Site.ID, SiteName: v.Site.Name, From: powerDateString(v.From), To: powerDateString(v.To), Every: v.Every,
		ReadingIntervalMinutes: int(v.Interval / time.Minute), Timezone: loc.String(),
		Options: options, Lines: lines, Total: powerBreakdownLineDTO(v.Total, loc),
	}
}

var powerBreakdownHeader = []string{
	"site_id", "tenant_id", "site_code", "site_name", "every", "period_from", "period_to", "time_zone",
	"reading_interval_minutes", "kwh", "avg_kw", "max_kw", "avg_amps", "max_amps",
	"up_minutes", "readings", "expected_readings", "complete", "left_out_readings", "generated_at_utc",
}

func powerBreakdownRow(site, tenantID, siteCode, siteName, every string, from, to time.Time, intervalMinutes int, l services.PowerBreakdownLine, generated string) []string {
	return []string{
		site, safeCell(tenantID), safeCell(siteCode), safeCell(siteName), every,
		from.Format(time.RFC3339), to.Format(time.RFC3339), from.Location().String(),
		itoa(intervalMinutes), floatCell(l.KWh), floatCell(l.AvgKW), floatCell(l.MaxKW), floatCell(l.AvgAmps), floatCell(l.MaxAmps),
		itoa(l.UpMinutes), itoa(l.Readings), itoa(l.ExpectedReadings), yesNo(l.Complete), itoa(l.LeftOutReadings), generated,
	}
}

func floatCell(v *float64) string {
	if v == nil {
		return ""
	}
	return strconv.FormatFloat(*v, 'f', 2, 64)
}

// exportPowerBreakdown godoc
//
//	@Summary		Export a power consumption report as CSV
//	@Description	The same report as GET /sites/{id}/power/breakdown, one row per line plus a total row (every "total"), with blank cells where a line has no readings. Needs export access; the file is entered in the register of issued exports and audited.
//	@Tags			exports
//	@Produce		text/csv
//	@Param			site_id	query		string	true	"Site id"
//	@Param			from	query		string	true	"First day, 2026-12-01"
//	@Param			to		query		string	true	"Last day (not in the future)"
//	@Param			every	query		string	false	"15m, 1h, 1d, 1w or 1mo; left out picks the finest that fits"
//	@Success		200		{file}		file
//	@Failure		400		{object}	dto.ErrorResponse
//	@Failure		403		{object}	dto.ErrorResponse
//	@Router			/api/v1/exports/power-breakdown.csv [get]
func (a *api) exportPowerBreakdown(c *gin.Context) {
	siteID := strings.TrimSpace(c.Query("site_id"))
	if siteID == "" {
		a.fail(c, badRequest("give the site to export"))
		return
	}
	in, err := parsePowerBreakdownQuery(c, siteID)
	if err != nil {
		a.fail(c, err)
		return
	}
	exp, err := a.registry.PowerBreakdownCSV(c.Request.Context(), actorFrom(c), siteID, in)
	if err != nil {
		a.fail(c, err)
		return
	}
	generated := time.Now().UTC().Format(time.RFC3339)
	intervalMinutes := int(exp.Interval / time.Minute)
	rows := make([][]string, 0, len(exp.Lines)+1)
	for _, l := range exp.Lines {
		rows = append(rows, powerBreakdownRow(exp.Site.ID, exp.Site.TenantID, exp.Site.SiteCode, exp.Site.Name, exp.Every, l.From, l.To, intervalMinutes, l, generated))
	}
	totalFrom, totalTo := exp.Total.From, exp.Total.To
	rows = append(rows, powerBreakdownRow(exp.Site.ID, exp.Site.TenantID, exp.Site.SiteCode, exp.Site.Name, "total", totalFrom, totalTo, intervalMinutes, exp.Total, generated))

	name := fmt.Sprintf("coloplus-power-breakdown_%s_%s_%s.csv", exp.Site.SiteCode, powerDateString(exp.From), powerDateString(exp.To))
	a.issueCSV(c, "power_breakdown", name, map[string]any{
		"site_id": siteID, "from": powerDateString(exp.From), "to": powerDateString(exp.To), "every": exp.Every,
	}, powerBreakdownHeader, rows)
}
