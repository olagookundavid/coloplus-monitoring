package services

import (
	"context"
	"time"

	"coloplus-backend/internal/domain"
	"coloplus-backend/internal/ports"
)

// liveSite is what the registry says about a site right now. A site that is on
// the registry never waits for a human report to have a status (DECISIONS 083).
type liveSite struct {
	// OnRegistry is set once the site has a registry start date that has come.
	OnRegistry bool
	Down       bool
	// Source is what the site is running on while up and known: the generator
	// while it runs, otherwise the grid while it is on; empty when unknown.
	Source domain.PowerSource
}

// registryLive reads the live state of the sites that are on the registry. It
// is nil-safe: with no registry every site is simply not on it.
func registryLive(ctx context.Context, repo ports.RegistryRepository, sites []domain.Site, now time.Time, loc *time.Location) (map[string]liveSite, error) {
	out := map[string]liveSite{}
	if repo == nil || len(sites) == 0 {
		return out, nil
	}
	ids := make([]string, len(sites))
	for i, s := range sites {
		ids[i] = s.ID
	}
	ops, err := repo.Operations(ctx, ids)
	if err != nil {
		return nil, err
	}
	// Only the last entry of each track at or before now is needed.
	events, err := repo.ActiveEvents(ctx, ids, now)
	if err != nil {
		return nil, err
	}
	bySite := groupBySite(events)
	y, m, d := now.In(loc).Date()
	today := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	for _, site := range sites {
		start := ops[site.ID].RegistryStartedOn
		if start == nil || dateString(*start) > dateString(today) {
			continue
		}
		ev := bySite[site.ID]
		live := liveSite{OnRegistry: true, Down: domain.StateAt(ev, domain.TrackStatus, now).Value == domain.StatusDown}
		if !live.Down {
			switch {
			case domain.StateAt(ev, domain.TrackGenerator, now).Value == domain.GeneratorRunning && site.HasSource(domain.SourceGenerator):
				live.Source = domain.SourceGenerator
			case domain.StateAt(ev, domain.TrackGrid, now).Value == domain.GridOn && site.HasSource(domain.SourceGrid):
				live.Source = domain.SourceGrid
			}
		}
		out[site.ID] = live
	}
	return out, nil
}
