// Command api is the Coloplus backend. This file is the composition root:
// it reads config, builds every concrete type, wires them together and owns
// the shutdown order. No business logic lives here.
//
//	@title			Coloplus Remote Monitoring API
//	@version		1.0
//	@description	Backend for the Coloplus remote monitoring portal.
//	@BasePath		/
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"coloplus-backend/config"
	"coloplus-backend/internal/adapters/mail"
	"coloplus-backend/internal/adapters/postgres"
	"coloplus-backend/internal/adapters/security"
	"coloplus-backend/internal/domain"
	"coloplus-backend/internal/platform"
	"coloplus-backend/internal/ports"
	"coloplus-backend/internal/services"
	"coloplus-backend/internal/sql/migrations"
	httpapi "coloplus-backend/internal/transport/http"
	"coloplus-backend/internal/transport/jobs"

	"pkg-common/logger"
	"pkg-common/middleware"
	"pkg-common/token"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "fatal:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	cfg, err := config.FromEnv()
	if err != nil {
		return err
	}
	log := logger.New(logger.Options{
		App:         cfg.App.Name,
		Environment: cfg.App.Env,
		JSON:        cfg.IsProduction(),
		Level:       parseLevel(cfg.App.LogLevel),
	})

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	// `api migrate` applies pending migrations and exits. It runs as its own
	// step before a deploy, never implicitly on start.
	if len(args) > 0 && args[0] == "migrate" {
		return postgres.Migrate(ctx, cfg.DB.URL, migrations.FS, log)
	}
	// `api create-admin <email> <full name>` creates the first administrator.
	// The password is read from ADMIN_PASSWORD so it never lands in shell
	// history or the process list.
	if len(args) > 0 && args[0] == "create-admin" {
		return createAdmin(ctx, cfg, log, args[1:])
	}
	// `api reset-mfa <email>` switches off a person's two-step verification
	// when no administrator is left who can do it from the portal.
	if len(args) > 0 && args[0] == "reset-mfa" {
		return resetMFA(ctx, cfg, log, args[1:])
	}
	// `api logout-all` signs everybody out at once; they sign in again.
	if len(args) > 0 && args[0] == "logout-all" {
		return logoutAll(ctx, cfg, log)
	}
	// `api check-storage` proves the file-storage keys and bucket work by
	// sending, reading back and deleting one tiny test file.
	if len(args) > 0 && args[0] == "check-storage" {
		return checkStorage(ctx, cfg, log)
	}
	// `api seed` inserts a sample dataset for local development. Dev-only,
	// safe to run more than once.
	if len(args) > 0 && args[0] == "seed" {
		return seed(ctx, cfg, log)
	}
	// `api seed-demo` attaches sample history to people who are already
	// invited (by email), on the TEST- sites. Safe for production: it makes no
	// users, sets no password and sends no email.
	if len(args) > 0 && args[0] == "seed-demo" {
		return seedDemo(ctx, cfg, log, args[1:])
	}
	// `api import-sites <csv-file> [--apply]` loads real sites from a CSV file
	// as a local, one-off job. Without --apply it only reports what would happen.
	if len(args) > 0 && args[0] == "import-sites" {
		return importSites(ctx, cfg, log, args[1:])
	}
	if len(args) > 0 {
		return fmt.Errorf("unknown command %q (known: migrate, create-admin, reset-mfa, logout-all, seed, seed-demo, check-storage, import-sites)", args[0])
	}
	return serve(ctx, cfg, log)
}

func serve(ctx context.Context, cfg config.Config, log *slog.Logger) error {
	// Infrastructure.
	pool, err := postgres.NewPool(ctx, postgres.PoolConfig{
		URL:      cfg.DB.URL,
		MaxConns: cfg.DB.MaxConns,
		MinConns: cfg.DB.MinConns,
		Timezone: cfg.DB.Timezone,
	})
	if err != nil {
		return err
	}
	db := postgres.NewDB(pool)

	workers, err := platform.NewWorkerPool(platform.WorkerPoolConfig{
		Size:      cfg.Workers.Size,
		QueueSize: cfg.Workers.QueueSize,
	}, log)
	if err != nil {
		return err
	}

	loc, err := time.LoadLocation(cfg.App.ReportingTimezone)
	if err != nil {
		return fmt.Errorf("loading reporting time zone: %w", err)
	}
	tokenMaker, err := token.NewPasetoMaker(cfg.Auth.TokenKey)
	if err != nil {
		return fmt.Errorf("creating token maker: %w", err)
	}
	secretBox, err := security.NewSecretBox(cfg.Auth.SecretsKey)
	if err != nil {
		return err
	}
	clock := platform.SystemClock{}
	hasher := security.NewBcryptHasher(cfg.Auth.BcryptCost)

	// Persistence.
	txManager := postgres.NewTxManager(db)
	userRepo := postgres.NewUserRepository(db)
	siteRepo := postgres.NewSiteRepository(db)
	reportRepo := postgres.NewReportRepository(db)
	incidentRepo := postgres.NewIncidentRepository(db)
	incidentCorrectionRepo := postgres.NewIncidentCorrectionRepository(db)
	disputeRepo := postgres.NewDisputeRepository(db)
	ticketRepo := postgres.NewTicketRepository(db)
	acceptanceRepo := postgres.NewAcceptanceRepository(db)
	attachmentRepo := postgres.NewAttachmentRepository(db)
	fuelRepo := postgres.NewFuelRepository(db)
	notificationRepo := postgres.NewNotificationRepository(db)
	userTokenRepo := postgres.NewUserTokenRepository(db)
	recoveryRepo := postgres.NewRecoveryCodeRepository(db)

	// Audit: batched by default, transactional where a feature asks for it.
	auditStore := postgres.NewAuditRepository(db)
	auditBatcher, err := platform.NewBatcher(platform.BatcherConfig{
		Name:         "audit",
		MaxItems:     cfg.Audit.BatchSize,
		Interval:     cfg.Audit.BatchInterval,
		QueueSize:    cfg.Audit.QueueSize,
		Overflow:     platform.OverflowBlock,
		BlockTimeout: 250 * time.Millisecond,
	}, auditStore.InsertBatch, log)
	if err != nil {
		return err
	}
	audit := services.NewAuditService(auditStore, auditBatcher, clock, log)

	mailEvents, err := newMailEvents(cfg)
	if err != nil {
		return err
	}
	mailer, err := newMailer(cfg, log)
	if err != nil {
		return err
	}

	// Use cases.
	alertRepo := postgres.NewAlertRepository(db)
	notifications := services.NewNotificationService(notificationRepo, mailer, audit, clock, log).WithAlerts(alertRepo).WithMailEvents(mailEvents)
	accounts := services.NewAccountService(userRepo, userTokenRepo, hasher, txManager, notifications, audit, clock, cfg.Mail.BaseURL)
	incidents := services.NewIncidentService(incidentRepo, siteRepo, userRepo, txManager, audit, clock,
		notifications, loc, cfg.Mail.BaseURL)
	corrections := services.NewCorrectionService(incidentCorrectionRepo, incidentRepo, txManager, audit, clock)
	disputes := services.NewDisputeService(disputeRepo, reportRepo, siteRepo, userRepo, txManager, audit, clock,
		notifications, loc, cfg.Mail.BaseURL).WithResponseTime(time.Duration(cfg.Response.DisputeHours) * time.Hour)
	tickets := services.NewTicketService(ticketRepo, incidentRepo, siteRepo, userRepo, txManager, audit, clock,
		notifications, cfg.Mail.BaseURL)
	objectStore, err := newObjectStore(cfg)
	if err != nil {
		return err
	}
	if objectStore == nil {
		log.Warn("file storage is not configured; attachments are switched off")
	}
	attachments := services.NewAttachmentService(attachmentRepo, objectStore, ticketRepo, incidentRepo, disputeRepo,
		acceptanceRepo, txManager, audit, clock, services.AttachmentConfig{
			MaxBytes: cfg.Storage.MaxUploadBytes, UploadTTL: cfg.Storage.UploadTTL,
			DownloadTTL: cfg.Storage.DownloadTTL, PendingTTL: cfg.Storage.PendingTTL,
		}).WithReports(reportRepo)
	fuelService := services.NewFuelService(fuelRepo, siteRepo, reportRepo, userRepo, txManager, audit, clock,
		notifications, loc, cfg.Mail.BaseURL, cfg.Fuel.LowHours)
	registryRepo := postgres.NewRegistryRepository(db)
	liveGate := services.NewLiveGate(registryRepo, clock, loc, cfg.Figures.AmpsDivisor, cfg.Figures.PowerInterval)
	acceptance := services.NewAcceptanceService(acceptanceRepo, siteRepo, userRepo, txManager, audit, clock,
		notifications, loc, cfg.Mail.BaseURL, liveGate).WithEscalation(time.Duration(cfg.Response.AcceptanceEscalateDays) * 24 * time.Hour)
	sla := domain.SLA{TargetPercent: cfg.SLA.TargetPercent, AtRiskPoints: cfg.SLA.AtRiskPoints}
	maintenanceRepo := postgres.NewMaintenanceRepository(db)
	adjustments := services.NewAdjustments(maintenanceRepo, reportRepo, loc, cfg.Figures.MidnightCarryOver)
	directory := services.NewDirectoryService(postgres.NewDirectoryRepository(db), log)
	dashboard := services.NewDashboardService(siteRepo, reportRepo, incidentRepo, fuelRepo, clock, loc, cfg.Dashboard.CacheTTL, cfg.Fuel.LowHours).WithSLA(sla).WithAdjustments(adjustments)
	periodRepo := postgres.NewPeriodClosureRepository(db)
	registryService := services.NewRegistryService(registryRepo, siteRepo, userRepo, incidents, reportRepo, periodRepo, txManager, audit, clock, notifications, loc,
		cfg.Mail.BaseURL, domain.RegistryRules{BackdateWindow: time.Duration(cfg.Figures.RegistryBackdateHours) * time.Hour}).WithFuel(fuelRepo, cfg.Fuel.LowHours).WithAmpsDivisor(cfg.Figures.AmpsDivisor).WithPowerInterval(cfg.Figures.PowerInterval)
	roleRepo := postgres.NewRoleRepository(db)
	registryService.WithRoles(roleRepo)
	fuelService.WithRegistry(registryRepo, registryService)
	dashboard.WithRegistry(registryRepo)
	disputes.WithRegistry(registryRepo)
	tickets.WithRegistry(registryRepo, loc)
	approvals := services.NewApprovalService(reportRepo, incidentRepo, maintenanceRepo, registryRepo, siteRepo)
	exportService := services.NewExportService(siteRepo, reportRepo, disputeRepo, incidentRepo, txManager, audit, clock, loc).WithAcceptances(acceptanceRepo).WithSnapshots(postgres.NewIssuedExportRepository(db), objectStore).WithRuns(postgres.NewCalculationRunRepository(db)).WithSLA(sla).WithAdjustments(adjustments).WithRegistry(registryRepo, domain.RegistryRules{BackdateWindow: time.Duration(cfg.Figures.RegistryBackdateHours) * time.Hour}).WithFuel(fuelRepo).WithApprovals(approvals)
	periods := services.NewPeriodService(periodRepo, exportService, txManager, audit, clock, loc, cfg.Periods.CloseGraceDays)
	anomalies := services.NewAnomalyService(siteRepo, reportRepo, incidentRepo, userRepo, notifications, clock, loc, cfg.Mail.BaseURL)
	reportService := services.NewReportService(reportRepo, siteRepo, txManager, audit, clock, loc).WithPeriods(periodRepo).WithAdjustments(adjustments).WithRegistry(registryRepo, userRepo)
	registryService.WithReportService(reportService)
	authService, err := services.NewAuthService(userRepo, hasher, security.NewPasetoIssuer(tokenMaker),
		security.NewTOTP(cfg.Auth.MFAIssuer), secretBox, recoveryRepo, txManager, notifications, audit, clock, cfg.Auth.AccessTokenTTL, log)
	if err != nil {
		return err
	}
	digest := services.NewDigestService(userRepo, postgres.NewDigestPreferenceRepository(db), authService, dashboard, incidentRepo,
		notifications, clock, loc, cfg.Mail.BaseURL).WithRegistry(registryService, reportRepo)

	// Scheduled jobs register here; a bad cron spec fails the boot.
	scheduler := jobs.NewScheduler(log)
	if err := scheduler.Add("dispatch-emails", cfg.Jobs.DispatchEmailsCron, func(ctx context.Context) error {
		res, err := notifications.Dispatch(ctx)
		if res.Sent+res.Retrying+res.Failed > 0 {
			log.Info("emails dispatched", "sent", res.Sent, "retrying", res.Retrying, "failed", res.Failed)
		}
		return err
	}); err != nil {
		return err
	}
	if err := scheduler.Add("incident-alerts", cfg.Jobs.IncidentAlertsCron, func(ctx context.Context) error {
		n, err := incidents.AlertOverdue(ctx)
		if n > 0 {
			log.Info("overdue incident alerts queued", "emails", n)
		}
		return err
	}); err != nil {
		return err
	}
	if err := scheduler.Add("acceptance-alerts", cfg.Jobs.AcceptanceAlertsCron, func(ctx context.Context) error {
		n, err := acceptance.AlertOverdue(ctx)
		if n > 0 {
			log.Info("overdue acceptance alerts queued", "emails", n)
		}
		return err
	}); err != nil {
		return err
	}
	if err := scheduler.Add("registry-close", cfg.Jobs.RegistryCloseCron, func(ctx context.Context) error {
		sum, err := reportService.CloseRegistryDays(ctx)
		if sum.Created > 0 || sum.Finalised > 0 || sum.Revised > 0 || sum.Skipped > 0 {
			log.Info("registry days closed", "closed", sum.Created, "finalised_drafts", sum.Finalised,
				"revised", sum.Revised, "skipped", sum.Skipped)
		}
		for _, p := range sum.Problems {
			log.Warn("registry day not closed", "detail", p)
		}
		return err
	}); err != nil {
		return err
	}
	if err := scheduler.Add("dispute-alerts", cfg.Jobs.DisputeAlertsCron, func(ctx context.Context) error {
		n, err := disputes.AlertOverdue(ctx)
		if n > 0 {
			log.Info("overdue dispute alerts queued", "emails", n)
		}
		return err
	}); err != nil {
		return err
	}
	if err := scheduler.Add("fuel-alerts", cfg.Jobs.FuelAlertsCron, func(ctx context.Context) error {
		n, err := fuelService.AlertLow(ctx)
		if n > 0 {
			log.Info("low fuel alerts queued", "emails", n)
		}
		return err
	}); err != nil {
		return err
	}
	if err := scheduler.Add("voltage-readings", cfg.Jobs.VoltageCron, func(ctx context.Context) error {
		n, err := registryService.GenerateVoltage(ctx)
		if n > 0 {
			log.Info("simulated voltage readings made", "readings", n)
		}
		return err
	}); err != nil {
		return err
	}
	if err := scheduler.Add("power-readings", cfg.Jobs.PowerCron, func(ctx context.Context) error {
		n, err := registryService.GeneratePower(ctx)
		if n > 0 {
			log.Info("kW readings made", "readings", n)
		}
		return err
	}); err != nil {
		return err
	}
	if err := scheduler.Add("anomaly-alerts", cfg.Jobs.AnomalyAlertsCron, func(ctx context.Context) error {
		n, err := anomalies.Check(ctx)
		if n > 0 {
			log.Info("report anomaly alerts queued", "emails", n)
		}
		return err
	}); err != nil {
		return err
	}
	if err := scheduler.Add("retention", cfg.Jobs.RetentionCron, func(ctx context.Context) error {
		dryRun := !cfg.Retention.Enabled
		n, err := notifications.ApplyRetention(ctx, cfg.Retention.NotificationDays, dryRun)
		if n > 0 {
			log.Info("old emails", "count", n, "dry_run", dryRun, "older_than_days", cfg.Retention.NotificationDays)
		}
		return err
	}); err != nil {
		return err
	}
	if cfg.Jobs.WeeklyDigestEnabled {
		if err := scheduler.Add("weekly-digest", cfg.Jobs.WeeklyDigestCron, func(ctx context.Context) error {
			n, err := digest.SendWeekly(ctx)
			if n > 0 {
				log.Info("weekly digests queued", "emails", n)
			}
			return err
		}); err != nil {
			return err
		}
	}
	if err := scheduler.Add("attachment-gc", cfg.Jobs.AttachmentGCCron, func(ctx context.Context) error {
		dryRun := !cfg.Storage.GCEnabled
		n, err := attachments.ExpireAbandoned(ctx, dryRun)
		if n > 0 {
			log.Info("abandoned uploads", "count", n, "dry_run", dryRun)
		}
		return err
	}); err != nil {
		return err
	}
	scheduler.Start()

	// Transport.
	rateLimitCtx, stopRateLimit := context.WithCancel(context.Background())
	router := httpapi.NewRouter(httpapi.Deps{
		Log:         log,
		Production:  cfg.IsProduction(),
		CORSOrigins: cfg.CORS.AllowOrigins,
		RateLimit: middleware.RateLimitConfig{
			Enabled: cfg.RateLimit.Enabled,
			Rps:     cfg.RateLimit.Rps,
			Burst:   cfg.RateLimit.Burst,
		},
		AuthRateLimit: middleware.RateLimitConfig{
			Enabled: cfg.RateLimit.Enabled,
			Rps:     float64(cfg.RateLimit.AuthPerMinute) / 60,
			Burst:   cfg.RateLimit.AuthBurst,
		},
		RateLimitCtx:   rateLimitCtx,
		SwaggerEnabled: cfg.Swagger.Enabled,
		TokenMaker:     tokenMaker,
		Cookie: httpapi.CookieConfig{
			Name: cfg.Auth.CookieName, Domain: cfg.Auth.CookieDomain,
			Secure: cfg.Auth.CookieSecure, SameSite: sameSite(cfg.Auth.CookieSameSite),
		},
		Loc:           loc,
		Now:           clock.Now,
		Health:        services.NewHealthService(db),
		Auth:          authService,
		Accounts:      accounts,
		Notifications: notifications,
		Users:         services.NewUserService(userRepo, siteRepo, hasher, txManager, audit, clock, accounts, recoveryRepo, notifications),
		Sites:         services.NewSiteService(siteRepo, txManager, audit, liveGate).WithCreatorScope(userRepo),
		Reports:       reportService,
		Incidents:     incidents,
		Registry:      registryService,
		Approvals:     approvals,
		Roles:         services.NewRoleService(roleRepo, txManager, audit),
		Corrections:   corrections,
		Disputes:      disputes,
		Tickets:       tickets,
		Attachments:   attachments,
		Fuel:          fuelService,
		Alerts:        services.NewAlertService(alertRepo, clock),
		Audit:         audit,
		Acceptance:    acceptance,
		SiteOverviews: services.NewSiteOverviewService(siteRepo, reportRepo, incidentRepo, disputeRepo, acceptanceRepo, clock, loc).WithAdjustments(adjustments).WithRegistry(registryRepo),
		Maintenance: services.NewMaintenanceService(maintenanceRepo, siteRepo, userRepo, txManager, audit, clock, notifications, loc, cfg.Mail.BaseURL,
			domain.MaintenanceRules{NoticeHours: cfg.Figures.MaintenanceNoticeHours, MaxHours: cfg.Figures.MaintenanceMaxHours, MonthlyCapHours: cfg.Figures.MaintenanceMonthlyCapHours}),
		Exports:   exportService,
		Periods:   periods,
		Dashboard: dashboard,
		Directory: directory,
		Digest:    digest,
	})
	srv := &http.Server{
		Addr:              cfg.App.HTTPAddr,
		Handler:           router,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	_ = audit.Record(ctx, domain.AuditEvent{Action: "system.started", EntityType: "system", EntityID: cfg.App.Name})

	serveErr := make(chan error, 1)
	go func() {
		log.Info("listening", "addr", cfg.App.HTTPAddr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			serveErr <- err
		}
	}()

	select {
	case err := <-serveErr:
		log.Error("server failed", "error", err)
	case <-ctx.Done():
		log.Info("shutting down")
	}

	return shutdown(cfg.App.ShutdownTimeout, log, srv, stopRateLimit, scheduler, audit, auditBatcher, workers, pool.Close)
}

// shutdown runs the fixed order: stop taking requests, stop the scheduler and
// cancel running jobs, flush batchers and drain workers, close the database.
func shutdown(
	timeout time.Duration,
	log *slog.Logger,
	srv *http.Server,
	stopRateLimit context.CancelFunc,
	scheduler *jobs.Scheduler,
	audit *services.AuditService,
	auditBatcher *platform.Batcher[domain.AuditEvent],
	workers *platform.WorkerPool,
	closeDB func(),
) error {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()

	var errs []error

	if err := srv.Shutdown(ctx); err != nil {
		errs = append(errs, fmt.Errorf("http shutdown: %w", err))
	}
	stopRateLimit()

	scheduler.Stop()

	_ = audit.Record(ctx, domain.AuditEvent{Action: "system.stopping", EntityType: "system"})
	if err := auditBatcher.Close(ctx); err != nil {
		errs = append(errs, fmt.Errorf("flushing audit batcher: %w", err))
	}
	if err := workers.Drain(ctx); err != nil {
		errs = append(errs, err)
	}

	closeDB()
	log.Info("shutdown complete", "audit_dropped", auditBatcher.Dropped(), "audit_failed", auditBatcher.Failed())
	return errors.Join(errs...)
}

func parseLevel(s string) slog.Level {
	var l slog.Level
	if err := l.UnmarshalText([]byte(s)); err != nil {
		return slog.LevelInfo
	}
	return l
}

func sameSite(v string) http.SameSite {
	switch strings.ToLower(v) {
	case "strict":
		return http.SameSiteStrictMode
	case "none":
		return http.SameSiteNoneMode
	default:
		return http.SameSiteLaxMode
	}
}

func createAdmin(ctx context.Context, cfg config.Config, log *slog.Logger, args []string) error {
	password := os.Getenv("ADMIN_PASSWORD")
	if len(args) < 2 || password == "" {
		return errors.New("usage: ADMIN_PASSWORD=... api create-admin <email> <full name>")
	}
	users, closeDB, err := consoleUserService(ctx, cfg, log)
	if err != nil {
		return err
	}
	defer closeDB()

	admin, err := users.CreateInitialAdmin(ctx, args[0], strings.Join(args[1:], " "), password)
	if err != nil {
		return err
	}
	log.Info("administrator created", "email", admin.Email, "id", admin.ID)
	return nil
}

func resetMFA(ctx context.Context, cfg config.Config, log *slog.Logger, args []string) error {
	if len(args) != 1 {
		return errors.New("usage: api reset-mfa <email>")
	}
	users, closeDB, err := consoleUserService(ctx, cfg, log)
	if err != nil {
		return err
	}
	defer closeDB()

	user, err := users.ResetMFAByEmail(ctx, args[0])
	if err != nil {
		return err
	}
	log.Info("two-step verification reset; they set it up again at their next sign-in", "email", user.Email, "id", user.ID)
	return nil
}

func logoutAll(ctx context.Context, cfg config.Config, log *slog.Logger) error {
	users, closeDB, err := consoleUserService(ctx, cfg, log)
	if err != nil {
		return err
	}
	defer closeDB()

	n, err := users.LogoutEveryoneFromConsole(ctx)
	if err != nil {
		return err
	}
	log.Info("everybody is signed out; they sign in again", "accounts", n)
	return nil
}

// consoleUserService is the user service for the command-line tools: a small
// pool, no mail, audit rows written inside the transaction.
func consoleUserService(ctx context.Context, cfg config.Config, log *slog.Logger) (*services.UserService, func(), error) {
	pool, err := postgres.NewPool(ctx, postgres.PoolConfig{
		URL: cfg.DB.URL, MaxConns: 2, MinConns: 0, Timezone: cfg.DB.Timezone,
	})
	if err != nil {
		return nil, nil, err
	}
	db := postgres.NewDB(pool)
	// Audit rows are written inside the transaction, so no batcher is needed.
	audit := services.NewAuditService(postgres.NewAuditRepository(db), discardQueue{}, platform.SystemClock{}, log)
	users := services.NewUserService(postgres.NewUserRepository(db), postgres.NewSiteRepository(db),
		security.NewBcryptHasher(cfg.Auth.BcryptCost), postgres.NewTxManager(db), audit, platform.SystemClock{}, nil,
		postgres.NewRecoveryCodeRepository(db), nil)
	return users, pool.Close, nil
}

// discardQueue satisfies ports.AuditQueue for commands that only write
// transactional audit rows.
type discardQueue struct{}

func (discardQueue) Add(domain.AuditEvent) bool { return false }

// newMailer picks the email provider named in the config.
func newMailer(cfg config.Config, log *slog.Logger) (ports.Mailer, error) {
	if cfg.Mail.Provider == "resend" {
		return mail.NewResend(mail.ResendConfig{
			APIKey: cfg.Mail.ResendAPIKey, From: cfg.Mail.From,
			RatePerSecond: cfg.Mail.RatePerSecond, Timeout: cfg.Mail.Timeout,
		})
	}
	log.Warn("emails are only written to the log (MAIL_PROVIDER=log)")
	return mail.NewLog(log), nil
}
