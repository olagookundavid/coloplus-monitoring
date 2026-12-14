package httpapi

import (
	"fmt"
	"strconv"
	"strings"
	"time"

	"coloplus-backend/internal/services"

	"github.com/gin-gonic/gin"
)

var hourlyUptimeHeader = []string{
	"site_id", "customer_site_code", "coloplus_code", "site_name", "region",
	"date", "hour", "hour_start_local", "time_zone",
	"status", "minutes_down", "minutes_counted", "availability_percent",
	"basis", "generated_at_utc", "notes",
}

// hourlyUptimeNotes travels with every row so a figure copied into a
// spreadsheet still says what it means.
const hourlyUptimeNotes = "From the uptime registry's entries, the same as every screen. " +
	"A site counts only from its registry start date. The current hour counts only the minutes gone by (minutes_counted). " +
	"status: up, down (the whole hour) or partly_down."

// exportHourlyUptime godoc
//
//	@Summary		Export the uptime registry hour by hour as CSV
//	@Description	One row per site and local hour, from the uptime registry's entries, for charting the day-by-hour uptime outside the system. Each row has the day, the hour (0 to 23), status (up, down, partly_down, and pending_confirmation for Coloplus staff only; a customer is sent up), minutes down, minutes counted (60, less for the current hour) and availability. Only sites on the registry, and each only from its registry start date. At most 31 days; at most 100000 rows. Needs export access; the file is entered in the register of issued exports and audited.
//	@Tags			exports
//	@Produce		text/csv
//	@Param			from	query		string	true	"First day, 2026-12-01"
//	@Param			to		query		string	true	"Last day (not in the future); at most 31 days"
//	@Param			site_id	query		string	false	"One site; default every site in scope"
//	@Param			site_ids	query		string	false	"Several sites, separated by commas"
//	@Param			region	query		string	false	"Only sites in this region"
//	@Success		200		{file}		file
//	@Failure		400		{object}	dto.ErrorResponse
//	@Failure		403		{object}	dto.ErrorResponse
//	@Router			/api/v1/exports/hourly-uptime.csv [get]
func (a *api) exportHourlyUptime(c *gin.Context) {
	in := services.HourlyUptimeInput{SiteIDs: siteIDsFromQuery(c), Region: strings.TrimSpace(c.Query("region"))}
	var err error
	if in.From, err = services.ParseDate(c.Query("from")); err != nil {
		a.fail(c, err)
		return
	}
	if in.To, err = services.ParseDate(c.Query("to")); err != nil {
		a.fail(c, err)
		return
	}
	exp, err := a.registry.HourlyUptime(c.Request.Context(), actorFrom(c), in)
	if err != nil {
		a.fail(c, err)
		return
	}
	name := fmt.Sprintf("coloplus-hourly-uptime_%s_%s.csv", exp.From.Format("2006-01-02"), exp.To.Format("2006-01-02"))
	generated := exp.GeneratedAt.UTC().Format(time.RFC3339)
	rows := make([][]string, 0, len(exp.Rows))
	for _, r := range exp.Rows {
		availability := ""
		if r.WindowMinutes > 0 {
			availability = strconv.FormatFloat(100*float64(r.WindowMinutes-r.DownMinutes)/float64(r.WindowMinutes), 'f', 2, 64)
		}
		rows = append(rows, []string{
			r.Site.ID, safeCell(r.Site.CustomerSiteCode), safeCell(r.Site.ColoplusCode), safeCell(r.Site.Name), safeCell(r.Site.Region),
			r.Start.Format("2006-01-02"), strconv.Itoa(r.Hour), r.Start.Format(time.RFC3339), exp.Timezone,
			r.Status, strconv.Itoa(r.DownMinutes), strconv.Itoa(r.WindowMinutes), availability,
			"uptime registry entries", generated, hourlyUptimeNotes,
		})
	}
	a.issueCSV(c, "hourly_uptime", name, map[string]any{
		"from": exp.From.Format("2006-01-02"), "to": exp.To.Format("2006-01-02"), "site_id": strings.Join(in.SiteIDs, ","), "region": in.Region,
	}, hourlyUptimeHeader, rows)
}
