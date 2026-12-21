package services

import (
	"context"
	"math"
	"math/rand/v2"
	"time"

	"coloplus-backend/internal/domain"
	"coloplus-backend/internal/ports"
)

// LiveGate is the rule that a site goes live only when its kW ranges are set for
// all five operating periods and it has been read (DECISIONS 099, 101). Every way
// a site can become active goes through it: acceptance and an edit of the site.
type LiveGate struct {
	repo    ports.RegistryRepository
	clock   ports.Clock
	loc     *time.Location
	divisor float64
	every   time.Duration // the system's reading interval
	random  func() float64
}

func NewLiveGate(repo ports.RegistryRepository, clock ports.Clock, loc *time.Location, ampsDivisor float64, readEvery time.Duration) *LiveGate {
	if !domain.ValidPowerInterval(readEvery) {
		readEvery = domain.DefaultPowerInterval
	}
	return &LiveGate{repo: repo, clock: clock, loc: loc, divisor: ampsDivisor, every: readEvery, random: rand.Float64}
}

// errNoPowerRanges is the plain reason a site cannot go live yet.
func errNoPowerRanges() error {
	return invalid("set the site's minimum and maximum kW for all five operating periods before it goes live")
}

// completeProfile reports whether bands hold a valid range for every period.
func completeProfile(bands []domain.PowerBand) bool {
	return len(domain.ValidatePowerProfile(bands)) == 0
}

// RequireRanges refuses a site whose kW ranges are not all set. It changes nothing.
func (g *LiveGate) RequireRanges(ctx context.Context, siteID string) ([]domain.PowerBand, error) {
	all, err := g.repo.PowerRanges(ctx, []string{siteID})
	if err != nil {
		return nil, err
	}
	if !completeProfile(all[siteID]) {
		return nil, errNoPowerRanges()
	}
	return all[siteID], nil
}

// AdmitLive is called inside the transaction that makes a site active. It
// refuses a site without its ranges and, when the site has no reading yet, makes
// the first one for the current slot, so a site is never active without having
// been read. A slot that already has a reading keeps it. The first reading is the
// one exception to "made only after the slot is over": it is made at once, for
// the slot now running, and for the minutes of it that are left.
func (g *LiveGate) AdmitLive(ctx context.Context, siteID string) error {
	bands, err := g.RequireRanges(ctx, siteID)
	if err != nil {
		return err
	}
	latest, err := g.repo.LatestPower(ctx, []string{siteID})
	if err != nil {
		return err
	}
	if _, ok := latest[siteID]; ok {
		return nil
	}
	now := g.clock.Now()
	slot := domain.SlotStart(now, g.every, g.loc)
	end := domain.NextSlot(slot, g.every, g.loc)
	up := int(math.Ceil(end.Sub(now).Minutes()))
	if whole := int(end.Sub(slot) / time.Minute); up > whole {
		up = whole
	}
	if up < 1 {
		up = 1
	}
	r, ok := newPowerReading(siteID, slot, g.every, up, bands, nil, g.divisor, g.loc, g.random)
	if !ok {
		return errNoPowerRanges()
	}
	_, err = g.repo.SavePower(ctx, []domain.PowerReading{r})
	return err
}
