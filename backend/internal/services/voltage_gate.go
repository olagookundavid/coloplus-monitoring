package services

import (
	"context"
	"math/rand/v2"
	"time"

	"coloplus-backend/internal/domain"
	"coloplus-backend/internal/ports"
)

// VoltageGate is the rule that a site goes live only when its voltage range is
// set and it has been read (DECISIONS 099). Every way a site can become active
// goes through it: acceptance, an edit of the site, and nothing else.
type VoltageGate struct {
	repo   ports.RegistryRepository
	clock  ports.Clock
	random func() float64
}

func NewVoltageGate(repo ports.RegistryRepository, clock ports.Clock) *VoltageGate {
	return &VoltageGate{repo: repo, clock: clock, random: rand.Float64}
}

// errNoVoltageRange is the plain reason a site cannot go live yet.
func errNoVoltageRange() error {
	return invalid("set the site's voltage range (minimum and maximum) before it goes live")
}

// RequireRange refuses a site that has no voltage range. It changes nothing.
func (g *VoltageGate) RequireRange(ctx context.Context, siteID string) (domain.SiteOperations, error) {
	ops, err := g.repo.Operations(ctx, []string{siteID})
	if err != nil {
		return domain.SiteOperations{}, err
	}
	o, ok := ops[siteID]
	if !ok || o.VoltageMin == nil || o.VoltageMax == nil {
		return domain.SiteOperations{}, errNoVoltageRange()
	}
	return o, nil
}

// AdmitLive is called inside the transaction that makes a site active. It
// refuses a site without a range and, when the site has no reading yet, makes
// the first one for the current hour, so a site is never active without having
// been read. An hour that already has a reading keeps it.
func (g *VoltageGate) AdmitLive(ctx context.Context, siteID string) error {
	o, err := g.RequireRange(ctx, siteID)
	if err != nil {
		return err
	}
	latest, err := g.repo.LatestVoltage(ctx, []string{siteID})
	if err != nil {
		return err
	}
	if _, ok := latest[siteID]; ok {
		return nil
	}
	lo, hi := *o.VoltageMin, *o.VoltageMax
	hour := g.clock.Now().Truncate(time.Hour)
	_, err = g.repo.SaveVoltage(ctx, []domain.VoltageReading{{
		SiteID: siteID, HourStart: hour, Volts: drawVolts(lo, hi, g.random), RangeMin: lo, RangeMax: hi,
	}})
	return err
}
