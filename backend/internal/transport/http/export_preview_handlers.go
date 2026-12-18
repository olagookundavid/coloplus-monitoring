package httpapi

import (
	"net/http"
	"strings"
	"time"

	"coloplus-backend/internal/domain"
	"coloplus-backend/internal/dto"
	"coloplus-backend/internal/services"

	"github.com/gin-gonic/gin"
)

// previewMonthly godoc
//
//	@Summary		Monthly performance pack (JSON preview)
//	@Description	The same monthly performance pack as the CSV export, as JSON, for the Exports tab's on-screen PDF preview. Not entered in the issued-exports register and not audited (DECISIONS 095): the preview feeds a dashboard, not the export itself. Needs export access.
//	@Tags			exports
//	@Produce		json
//	@Param			month	query		string	true	"Month, 2026-12"
//	@Param			region	query		string	false	"Only sites in this region"
//	@Success		200		{object}	dto.PerformancePreviewResponse
//	@Failure		400		{object}	dto.ErrorResponse
//	@Router			/api/v1/exports/monthly-performance/preview [get]
func (a *api) previewMonthly(c *gin.Context) {
	month, err := time.Parse("2006-01", c.Query("month"))
	if err != nil {
		a.fail(c, badRequest("the month must look like 2026-12"))
		return
	}
	region := strings.TrimSpace(c.Query("region"))
	pack, err := a.exports.PreviewMonthlyPerformance(c.Request.Context(), actorFrom(c), month, region)
	if err != nil {
		a.fail(c, err)
		return
	}

	resp := dto.PerformancePreviewResponse{
		Month: pack.From.Format("2006-01"), From: pack.From.Format("2006-01-02"), To: pack.To.Format("2006-01-02"),
		Region: region, Timezone: pack.Timezone, GeneratedAt: pack.GeneratedAt, SitesAssessed: len(pack.Rows),
		Sites: make([]dto.PerformancePreviewSiteDTO, 0, len(pack.Rows)),
	}
	var sumAvail float64
	var nAvail int
	for _, r := range pack.Rows {
		site := dto.PerformancePreviewSiteDTO{
			SiteID: r.Site.ID, SiteName: r.Site.Name, Region: r.Site.Region,
			AvailabilityPercent: r.Summary.ReportedAvailability, IncidentsStarted: r.IncidentsStarted, GeneratorHours: r.GeneratorHours,
		}
		if len(r.PowerModeMinutes) > 0 {
			site.PowerModeMinutes = make(map[string]int, len(r.PowerModeMinutes))
			for mode, minutes := range r.PowerModeMinutes {
				site.PowerModeMinutes[string(mode)] = minutes
			}
		}
		if r.Summary.ReportedAvailability != nil {
			sumAvail += *r.Summary.ReportedAvailability
			nAvail++
		}
		resp.IncidentsStarted += r.IncidentsStarted
		if r.SLA != nil {
			target := r.SLA.TargetPercent
			site.SLATargetPercent, site.SLAStatus = &target, string(r.SLA.Status)
			site.BelowTarget = r.SLA.Status != domain.SLAMet
			if site.BelowTarget {
				resp.SitesBelowTarget++
			}
		}
		resp.Sites = append(resp.Sites, site)
	}
	if nAvail > 0 {
		avg := sumAvail / float64(nAvail)
		resp.AverageAvailabilityPercent = &avg
	}
	c.JSON(http.StatusOK, resp)
}

// previewWeekly godoc
//
//	@Summary		Weekly exception report (JSON preview)
//	@Description	The same weekly exception report as the CSV export, as JSON, for the Exports tab's on-screen PDF preview. Not entered in the issued-exports register and not audited (DECISIONS 095): the preview feeds a dashboard, not the export itself. Needs export access.
//	@Tags			exports
//	@Produce		json
//	@Param			week_start	query		string	true	"The Monday, 2026-12-07"
//	@Param			region		query		string	false	"Only sites in this region"
//	@Success		200			{object}	dto.ExceptionPreviewResponse
//	@Failure		400			{object}	dto.ErrorResponse
//	@Router			/api/v1/exports/weekly-exceptions/preview [get]
func (a *api) previewWeekly(c *gin.Context) {
	start, err := services.ParseDate(c.Query("week_start"))
	if err != nil {
		a.fail(c, err)
		return
	}
	region := strings.TrimSpace(c.Query("region"))
	rep, err := a.exports.PreviewWeeklyExceptions(c.Request.Context(), actorFrom(c), start, region)
	if err != nil {
		a.fail(c, err)
		return
	}

	resp := dto.ExceptionPreviewResponse{
		WeekStart: rep.From.Format("2006-01-02"), From: rep.From.Format("2006-01-02"), To: rep.To.Format("2006-01-02"),
		Region: region, Timezone: rep.Timezone, GeneratedAt: rep.GeneratedAt, SitesInView: rep.SitesInView,
		Sites: make([]dto.ExceptionPreviewSiteDTO, 0, len(rep.Rows)),
	}
	for _, r := range rep.Rows {
		resp.Sites = append(resp.Sites, dto.ExceptionPreviewSiteDTO{
			SiteID: r.Site.ID, SiteName: r.Site.Name, Region: r.Site.Region,
			OutageMinutes: r.OutageMinutes, DaysWithoutReport: r.DaysWithoutReport,
			OpenIncidents: r.OpenIncidents, OverdueIncidents: r.OverdueIncidents, OpenDisputes: r.OpenDisputes,
			ShortOutages: r.ShortOutages, Reasons: r.Reasons,
		})
	}
	c.JSON(http.StatusOK, resp)
}

// previewOperationsHealth godoc
//
//	@Summary		Operations health pack (JSON preview)
//	@Description	Late and backdated registry entries, voids, silent gaps and power mode mix; the approvals queue's open volume and ageing, with decided counts where the caller also holds audit.read; and fuel delivery frequency. Staff only (DECISIONS 097): refused to the customer role even though it needs nothing else published.read gates. No CSV export backs this preview.
//	@Tags			exports
//	@Produce		json
//	@Param			from	query		string	true	"First day, 2026-12-01"
//	@Param			to		query		string	true	"Last day, 2026-12-07"
//	@Param			region	query		string	false	"Only sites in this region"
//	@Success		200		{object}	dto.OperationsHealthPreviewResponse
//	@Failure		400		{object}	dto.ErrorResponse
//	@Failure		403		{object}	dto.ErrorResponse
//	@Router			/api/v1/exports/operations-health/preview [get]
func (a *api) previewOperationsHealth(c *gin.Context) {
	region := strings.TrimSpace(c.Query("region"))
	from, err := services.ParseDate(c.Query("from"))
	if err != nil {
		a.fail(c, err)
		return
	}
	to, err := services.ParseDate(c.Query("to"))
	if err != nil {
		a.fail(c, err)
		return
	}
	health, err := a.exports.PreviewOperationsHealth(c.Request.Context(), actorFrom(c), from, to, region)
	if err != nil {
		a.fail(c, err)
		return
	}

	resp := dto.OperationsHealthPreviewResponse{
		From: health.From.Format("2006-01-02"), To: health.To.Format("2006-01-02"), Region: region,
		GeneratedAt: health.GeneratedAt, Approvals: dto.OpsHealthApprovalsDTO{
			OpenCount: health.Approvals.OpenCount, OldestOpenHours: health.Approvals.OldestOpenHours,
			HasDecisionCounts: health.Approvals.HasDecisionCounts, RegistryApproved: health.Approvals.RegistryApproved,
			RegistryRejected: health.Approvals.RegistryRejected, MaintenanceApproved: health.Approvals.MaintenanceApproved,
			MaintenanceRejected: health.Approvals.MaintenanceRejected,
		},
		Sites: make([]dto.OpsHealthSiteDTO, 0, len(health.Sites)),
	}
	for _, r := range health.Sites {
		site := dto.OpsHealthSiteDTO{
			SiteID: r.Site.ID, SiteName: r.Site.Name, Region: r.Site.Region, State: r.Site.State,
			LateEntries: r.LateEntries, Voids: r.Voids, SilentGapHours: r.SilentGapHours,
		}
		if len(r.PowerModeMinutes) > 0 {
			site.PowerModeMinutes = make(map[string]int, len(r.PowerModeMinutes))
			for mode, minutes := range r.PowerModeMinutes {
				site.PowerModeMinutes[string(mode)] = minutes
			}
		}
		resp.Sites = append(resp.Sites, site)
	}
	for _, v := range health.VoidsByUser {
		resp.VoidsByUser = append(resp.VoidsByUser, dto.OpsHealthActorCountDTO{UserID: v.UserID, Count: v.Count})
	}
	for _, f := range health.Fuel {
		resp.Fuel = append(resp.Fuel, dto.OpsHealthFuelSiteDTO{
			SiteID: f.SiteID, SiteName: f.SiteName, Deliveries: f.Deliveries, MeanDaysBetween: f.MeanDaysBetween,
		})
	}
	a.respondNamed(c, http.StatusOK, resp)
}
