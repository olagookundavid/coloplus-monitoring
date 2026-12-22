package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"time"

	"coloplus-backend/config"
	"coloplus-backend/internal/adapters/postgres"
	"coloplus-backend/internal/domain"
	"coloplus-backend/internal/platform"
	"coloplus-backend/internal/services"
)

// importSites is `api import-sites <csv-file> [--apply]`: a local, one-off
// load of real site data. It runs directly against the database as the
// system account, bypassing HTTP and the admin MFA ceremony, since this is
// not something a browser ever does. Without --apply it only reports what
// SiteService.ImportCSV's own dry run would do.
func importSites(ctx context.Context, cfg config.Config, log *slog.Logger, args []string) error {
	if len(args) == 0 {
		return errors.New("usage: api import-sites <csv-file> [--apply]")
	}
	path := args[0]
	apply := false
	for _, a := range args[1:] {
		if a == "--apply" {
			apply = true
		}
	}

	data, err := os.ReadFile(path)
	if err != nil {
		return fmt.Errorf("reading %s: %w", path, err)
	}

	pool, err := postgres.NewPool(ctx, postgres.PoolConfig{
		URL: cfg.DB.URL, MaxConns: 4, MinConns: 0, Timezone: cfg.DB.Timezone,
	})
	if err != nil {
		return err
	}
	defer pool.Close()
	db := postgres.NewDB(pool)

	loc, err := time.LoadLocation(cfg.App.ReportingTimezone)
	if err != nil {
		return fmt.Errorf("loading reporting time zone: %w", err)
	}
	clock := platform.SystemClock{}
	audit := services.NewAuditService(postgres.NewAuditRepository(db), discardQueue{}, clock, log)
	txManager := postgres.NewTxManager(db)
	siteRepo := postgres.NewSiteRepository(db)
	registryRepo := postgres.NewRegistryRepository(db)
	liveGate := services.NewLiveGate(registryRepo, clock, loc, cfg.Figures.AmpsDivisor, cfg.Figures.PowerInterval)
	siteService := services.NewSiteService(siteRepo, txManager, audit, liveGate)

	actor := domain.Actor{
		UserID:      domain.SystemUserID,
		Permissions: map[domain.Permission]struct{}{domain.PermSitesManage: {}},
		AllSites:    true,
	}

	result, err := siteService.ImportCSV(ctx, actor, data, !apply)
	if err != nil {
		return err
	}

	log.Info("import finished", "dry_run", result.DryRun, "applied", result.Applied,
		"created", result.Created, "updated", result.Updated, "unchanged", result.Unchanged, "rejected", result.Rejected)
	for _, row := range result.Rows {
		if len(row.Problems) > 0 {
			log.Warn("row rejected", "line", row.Line, "tenant_id", row.TenantID, "problems", row.Problems)
		}
	}
	if !apply {
		fmt.Println("dry run only; rerun with --apply to write")
	}
	return nil
}
