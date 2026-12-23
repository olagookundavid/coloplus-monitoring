// Package httpapi is the HTTP transport: parse, call a service, map the result.
// It holds no business logic.
package httpapi

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"coloplus-backend/internal/dto"
	apperrors "coloplus-backend/internal/errors"
	"coloplus-backend/internal/services"

	"pkg-common/middleware"
	"pkg-common/token"

	"github.com/gin-gonic/gin"
)

// Deps is everything the router needs, built once in main.
type Deps struct {
	Log        *slog.Logger
	Production bool

	CORSOrigins    []string
	RateLimit      middleware.RateLimitConfig
	AuthRateLimit  middleware.RateLimitConfig
	RateLimitCtx   context.Context
	SwaggerEnabled bool

	TokenMaker token.Maker
	Cookie     CookieConfig

	// Loc is the reporting time zone; Now supplies the current time.
	Loc *time.Location
	Now func() time.Time

	Health        *services.HealthService
	Auth          *services.AuthService
	Accounts      *services.AccountService
	Notifications *services.NotificationService
	Users         *services.UserService
	Sites         *services.SiteService
	Reports       *services.ReportService
	Incidents     *services.IncidentService
	Corrections   *services.CorrectionService
	Disputes      *services.DisputeService
	Tickets       *services.TicketService
	Attachments   *services.AttachmentService
	Fuel          *services.FuelService
	Alerts        *services.AlertService
	Digest        *services.DigestService
	Periods       *services.PeriodService
	Maintenance   *services.MaintenanceService
	Audit         *services.AuditService
	Acceptance    *services.AcceptanceService
	SiteOverviews *services.SiteOverviewService
	Exports       *services.ExportService
	Dashboard     *services.DashboardService
	Registry      *services.RegistryService
	Approvals     *services.ApprovalService
	Roles         *services.RoleService
	// Directory names the users and sites a response mentions. Optional.
	Directory *services.DirectoryService
}

// api carries what every handler shares.
type api struct {
	log           *slog.Logger
	cookie        CookieConfig
	loc           *time.Location
	clock         clock
	auth          *services.AuthService
	accounts      *services.AccountService
	notifications *services.NotificationService
	users         *services.UserService
	sites         *services.SiteService
	reports       *services.ReportService
	incidents     *services.IncidentService
	corrections   *services.CorrectionService
	disputes      *services.DisputeService
	tickets       *services.TicketService
	attachments   *services.AttachmentService
	fuel          *services.FuelService
	alerts        *services.AlertService
	digest        *services.DigestService
	periods       *services.PeriodService
	maintenance   *services.MaintenanceService
	audit         *services.AuditService
	acceptance    *services.AcceptanceService
	siteOverviews *services.SiteOverviewService
	exports       *services.ExportService
	dashboard     *services.DashboardService
	registry      *services.RegistryService
	approvals     *services.ApprovalService
	roles         *services.RoleService
	directory     *services.DirectoryService
}

type clock struct{ now func() time.Time }

func (c clock) Now() time.Time { return c.now() }

func (a *api) fail(c *gin.Context, err error) { respondError(c, a.log, err) }

// NewRouter assembles the engine. Middleware order: request id, recover,
// CORS, security headers, rate limit, then auth on the groups that need it.
func NewRouter(d Deps) *gin.Engine {
	if d.Production {
		gin.SetMode(gin.ReleaseMode)
	}
	r := gin.New()
	_ = r.SetTrustedProxies(nil)

	// Health sits outside rate limiting and logging: uptime monitors probe it
	// with GET and HEAD every minute.
	health := healthHandler{health: d.Health, log: d.Log}
	r.GET("/healthcheck", health.check)
	r.HEAD("/healthcheck", health.check)

	r.Use(
		requestID(),
		middleware.Recover(d.Log),
		corsMiddleware(d.CORSOrigins),
		securityHeaders(d.Production),
		middleware.RateLimit(d.RateLimitCtx, d.RateLimit),
		accessLog(d.Log),
	)

	if d.SwaggerEnabled {
		registerSwagger(r)
	}

	h := &api{
		log: d.Log, cookie: d.Cookie, loc: d.Loc, clock: clock{d.Now},
		auth: d.Auth, accounts: d.Accounts, notifications: d.Notifications, users: d.Users, sites: d.Sites, reports: d.Reports, incidents: d.Incidents, corrections: d.Corrections, disputes: d.Disputes, tickets: d.Tickets, attachments: d.Attachments, fuel: d.Fuel, alerts: d.Alerts, digest: d.Digest, periods: d.Periods, maintenance: d.Maintenance, audit: d.Audit, acceptance: d.Acceptance, siteOverviews: d.SiteOverviews, exports: d.Exports, dashboard: d.Dashboard, registry: d.Registry, approvals: d.Approvals, roles: d.Roles, directory: d.Directory,
	}

	v1 := r.Group("/api/v1", limitBody(), jsonWrites())
	v1.GET("/ping", ping)

	// Sign-in has its own, tighter limit per client IP.
	v1.POST("/auth/login", middleware.RateLimit(d.RateLimitCtx, d.AuthRateLimit), h.login)
	v1.POST("/auth/logout", h.logout)
	// Recovery and invitation links are reached without a session, so they get
	// the same tight per-IP limit as sign-in.
	v1.POST("/auth/forgot-password", middleware.RateLimit(d.RateLimitCtx, d.AuthRateLimit), h.forgotPassword)
	v1.POST("/auth/set-password", middleware.RateLimit(d.RateLimitCtx, d.AuthRateLimit), h.setPassword)

	// The email provider reports bounces here. No session: the signature is the proof.
	v1.POST("/webhooks/resend", h.resendWebhook)

	// Everything below requires a valid token for an active user. Services
	// decide what each person may do, by permission and by site scope.
	authed := v1.Group("",
		middleware.Auth(d.TokenMaker, middleware.AuthConfig{CookieName: d.Cookie.Name}),
		loadActor(d.Auth, d.Log),
		customerView(),
	)
	authed.GET("/auth/me", h.me)
	authed.POST("/auth/mfa/setup", h.setupMFA)
	authed.POST("/auth/mfa/enable", h.enableMFA)
	authed.POST("/auth/mfa/recovery-codes", h.newRecoveryCodes)

	authed.POST("/users", h.createUser)
	authed.GET("/users", h.listUsers)
	authed.GET("/users/:id", h.getUser)
	authed.PATCH("/users/:id", h.updateUser)
	authed.POST("/users/:id/invite", h.resendInvite)
	authed.POST("/users/:id/reset-mfa", h.resetUserMFA)
	authed.POST("/auth/logout-all", h.logoutEveryone)
	authed.GET("/auth/devices", h.listDevices)
	authed.DELETE("/auth/devices/:id", h.forgetDevice)

	authed.GET("/notifications", h.listNotifications)
	authed.POST("/notifications/:id/retry", h.retryNotification)

	authed.POST("/sites", h.createSite)
	authed.POST("/sites/import", h.importSites)
	authed.GET("/sites", h.listSites)
	authed.GET("/sites/:id", h.getSite)
	authed.GET("/sites/:id/overview", h.siteOverview)
	authed.PUT("/sites/:id", h.updateSite)
	authed.POST("/sites/:id/daily-reports", h.createReport)

	authed.GET("/daily-reports", h.listReports)
	authed.GET("/daily-reports/:id", h.getReport)
	authed.PUT("/daily-reports/:id", h.saveReport)
	authed.POST("/daily-reports/:id/submit", h.submitReport)
	authed.POST("/daily-reports/:id/approve", h.approveReport)
	authed.POST("/daily-reports/:id/reject", h.rejectReport)
	authed.POST("/daily-reports/:id/corrections", h.startCorrection)

	authed.POST("/sites/:id/incidents", h.reportIncident)
	authed.GET("/incidents", h.listIncidents)
	authed.GET("/incidents/summary", h.incidentSummary)
	authed.GET("/incidents/:id", h.getIncident)
	authed.POST("/incidents/:id/assign", h.assignIncident)
	authed.POST("/incidents/:id/transition", h.transitionIncident)
	authed.POST("/incidents/:id/updates", h.addIncidentUpdate)
	authed.POST("/incidents/:id/publish", h.publishIncident)
	authed.POST("/incidents/:id/corrections", h.requestIncidentCorrection)
	authed.GET("/incident-corrections", h.listIncidentCorrections)
	authed.GET("/incident-corrections/:id", h.getIncidentCorrection)
	authed.POST("/incident-corrections/:id/approve", h.approveIncidentCorrection)
	authed.POST("/incident-corrections/:id/reject", h.rejectIncidentCorrection)

	authed.POST("/sites/:id/disputes", h.raiseDispute)
	authed.GET("/disputes", h.listDisputes)
	authed.GET("/disputes/summary", h.disputeSummary)
	authed.GET("/disputes/:id", h.getDispute)
	authed.POST("/disputes/:id/comments", h.commentDispute)
	authed.POST("/disputes/:id/transition", h.transitionDispute)

	authed.POST("/sites/:id/tickets", h.raiseTicket)
	authed.GET("/tickets", h.listTickets)
	authed.GET("/tickets/summary", h.ticketSummary)
	authed.GET("/tickets/:id", h.getTicket)
	authed.POST("/tickets/:id/comments", h.commentTicket)
	authed.POST("/tickets/:id/transition", h.transitionTicket)
	authed.POST("/tickets/:id/incident", h.linkTicketIncident)

	authed.GET("/alerts", h.listAlerts)
	authed.POST("/alerts/acknowledge-all", h.acknowledgeAllAlerts)
	authed.POST("/alerts/:id/acknowledge", h.acknowledgeAlert)
	authed.GET("/approvals", h.listApprovals)
	authed.GET("/registry/board", h.registryBoard)
	authed.GET("/registry/outages", h.registryOutages)
	authed.GET("/registry/summary", h.registrySummary)
	authed.GET("/downtime-reasons", h.downtimeReasons)
	authed.GET("/downtime-reasons/all", h.allDowntimeReasons)
	authed.POST("/downtime-reasons", h.createDowntimeReason)
	authed.PATCH("/downtime-reasons/:code", h.updateDowntimeReason)
	authed.GET("/sites/:id/registry", h.siteRegistry)
	authed.POST("/sites/:id/registry/events", h.recordRegistryEvent)
	authed.POST("/sites/:id/registry/power-mode", h.setPowerMode)
	authed.POST("/sites/:id/registry/past-outage", h.recordPastOutage)
	authed.POST("/sites/:id/registry/check-in", h.recordCheckin)
	authed.GET("/sites/:id/registry/check-ins", h.siteCheckins)
	authed.POST("/registry/check-ins/:id/void", h.voidCheckin)
	authed.GET("/registry/compliance", h.registryCompliance)
	authed.POST("/registry/events/:id/confirm", h.confirmRegistryEvent)
	authed.POST("/registry/events/:id/void", h.voidRegistryEvent)
	authed.POST("/registry/events/:id/approve", h.approveRegistryEvent)
	authed.POST("/registry/events/:id/reject", h.rejectRegistryEvent)
	authed.GET("/sites/:id/operations", h.siteOperations)
	authed.PUT("/sites/:id/operations", h.saveSiteOperations)
	authed.GET("/sites/:id/power-ranges", h.sitePowerRanges)
	authed.PUT("/sites/:id/power-ranges", h.saveSitePowerRanges)
	authed.GET("/sites/:id/power", h.sitePower)
	authed.GET("/sites/:id/power/breakdown", h.sitePowerBreakdown)
	authed.POST("/registry/close-days", h.closeRegistryDays)
	authed.GET("/roles", h.listRoles)
	authed.POST("/roles", h.createRole)
	authed.PATCH("/roles/:id", h.renameRole)
	authed.DELETE("/roles/:id", h.deleteRole)
	authed.PUT("/roles/:id/permissions", h.setRolePermissions)
	authed.PUT("/roles/:id/mfa", h.setRoleMFA)
	authed.GET("/sites/:id/alert-recipients/:kind", h.alertRule)
	authed.PUT("/sites/:id/alert-recipients/:kind", h.saveAlertRule)
	authed.POST("/sites/:id/maintenance", h.requestMaintenance)
	authed.GET("/maintenance", h.listMaintenance)
	authed.POST("/maintenance/:id/approve", h.approveMaintenance)
	authed.POST("/maintenance/:id/reject", h.rejectMaintenance)
	authed.POST("/maintenance/:id/cancel", h.cancelMaintenance)
	authed.GET("/periods", h.listPeriods)
	authed.POST("/periods/:month/close", h.closePeriod)
	authed.POST("/periods/:month/reopen", h.reopenPeriod)
	authed.POST("/calculation-runs", h.storeRun)
	authed.GET("/calculation-runs", h.listRuns)
	authed.GET("/calculation-runs/:id", h.getRun)
	authed.GET("/calculation-runs/:id/compare", h.compareRun)
	authed.GET("/digest/preference", h.getDigestPreference)
	authed.PUT("/digest/preference", h.setDigestPreference)

	authed.POST("/sites/:id/fuel", h.recordFuel)
	authed.GET("/sites/:id/fuel", h.fuelStatus)
	authed.POST("/fuel/:id/void", h.voidFuel)
	authed.GET("/sites/:id/fuel-settings", h.siteFuelSettings)
	authed.PUT("/sites/:id/fuel-settings", h.saveSiteFuelSettings)

	authed.POST("/attachments", h.requestUpload)
	authed.GET("/attachments", h.listAttachments)
	authed.POST("/attachments/:id/complete", h.completeUpload)
	authed.GET("/attachments/:id/download", h.downloadAttachment)

	authed.POST("/sites/:id/acceptance", h.requestAcceptance)
	authed.GET("/sites/:id/acceptance", h.getAcceptance)
	authed.POST("/sites/:id/acceptance/transition", h.transitionAcceptance)
	authed.GET("/acceptances", h.listAcceptances)

	authed.GET("/exports/issued", h.listIssuedExports)
	authed.GET("/exports/issued/:id/download", h.downloadIssuedExport)
	authed.GET("/exports/daily-summaries.csv", h.exportDailySummaries)
	authed.GET("/exports/incidents.csv", h.exportIncidents)
	authed.GET("/exports/hourly-uptime.csv", h.exportHourlyUptime)
	authed.GET("/exports/power-breakdown.csv", h.exportPowerBreakdown)
	authed.GET("/exports/monthly-performance.csv", h.exportMonthly)
	authed.GET("/exports/weekly-exceptions.csv", h.exportWeekly)
	authed.GET("/exports/commissioning-backlog.csv", h.exportBacklog)
	authed.GET("/exports/monthly-performance/preview", h.previewMonthly)
	authed.GET("/exports/weekly-exceptions/preview", h.previewWeekly)
	authed.GET("/exports/operations-health/preview", h.previewOperationsHealth)

	authed.GET("/audit", h.searchAudit)

	authed.GET("/dashboard/overview", h.overview)
	authed.GET("/dashboard/trend", h.trend)
	authed.GET("/dashboard/outages", h.listOutages)
	authed.GET("/incidents/:id/outages", h.incidentOutages)
	authed.GET("/dashboard/my-sites", h.mySites)

	r.NoRoute(func(c *gin.Context) {
		respondError(c, d.Log, apperrors.ErrNotFound)
	})
	return r
}

// ping godoc
//
//	@Summary	API ping
//	@Tags		system
//	@Produce	json
//	@Success	200	{object}	dto.PingResponse
//	@Router		/api/v1/ping [get]
func ping(c *gin.Context) {
	c.JSON(http.StatusOK, dto.PingResponse{Message: "pong"})
}
