package services

import (
	"context"
	"errors"
	"strings"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
)

// PowerChoice is one power mode: the code the API takes and the words people read.
type PowerChoice struct {
	Code  string
	Label string
}

func powerChoice(m domain.PowerMode) PowerChoice {
	return PowerChoice{Code: string(m.Code), Label: m.Label}
}

// powerChoices are the modes a site can run on.
func powerChoices(site domain.Site) []PowerChoice {
	modes := site.PowerModesFor()
	out := make([]PowerChoice, len(modes))
	for i, m := range modes {
		out[i] = powerChoice(m)
	}
	return out
}

// PowerModeInput is one request to change what is running a site.
type PowerModeInput struct {
	// Mode is one of the site's power sources.
	Mode       string
	OccurredAt *time.Time
	Note       string
	ClientKey  string
}

// PowerModeResult is what a power mode change did.
type PowerModeResult struct {
	// Entries are the generator and grid entries written, in the order written.
	Entries []domain.RegistryEvent
	// Pending is set when the change is late and waits for a supervisor; the
	// site's mode has not changed until it is approved.
	Pending bool
	// Repeated is set when the same request had already been recorded.
	Repeated bool
	// Mode is what is running the site now; empty when the registry cannot tell.
	Mode PowerChoice
}

// powerKey derives the key of one track's entry from the request's key, so a
// retry finds the entries it already made.
func powerKey(key string, track domain.RegistryTrack) string {
	if key == "" {
		return ""
	}
	return key + ":" + string(track)
}

var powerTracksInOrder = []domain.RegistryTrack{domain.TrackGenerator, domain.TrackGrid}

// SetPowerMode changes what is running a site: one request in place of a
// generator entry and a grid entry. It writes the entries that differ from the
// record at that moment, both at the same time and in one transaction, through
// Record, so every rule of an entry still applies (permission, site scope, the
// backdating window and a supervisor's approval for a late one, conflicts with
// later entries, revising a closed day, the generator's fuel). DECISIONS 089.
func (s *RegistryService) SetPowerMode(ctx context.Context, actor domain.Actor, siteID string, in PowerModeInput) (PowerModeResult, error) {
	if !actor.Can(domain.PermRegistryRecord) {
		return PowerModeResult{}, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return PowerModeResult{}, apperrors.ErrNotFound
	}
	site, err := s.sites.GetByID(ctx, siteID)
	if err != nil {
		return PowerModeResult{}, err
	}
	mode, ok := domain.PowerModeByCode(domain.PowerSource(strings.TrimSpace(in.Mode)))
	if !ok {
		return PowerModeResult{}, invalid("choose how the site is powered")
	}
	if !site.HasSource(mode.Code) {
		names := make([]string, 0, 3)
		for _, m := range site.PowerModesFor() {
			names = append(names, m.Label)
		}
		return PowerModeResult{}, invalid("%s is not a power source of this site; choose from %s", mode.Label, strings.Join(names, ", "))
	}

	now := s.clock.Now()
	occurred := now
	if in.OccurredAt != nil {
		occurred = *in.OccurredAt
	}
	if occurred.After(now) && !occurred.After(now.Add(time.Minute)) {
		occurred = now
	}

	// A retry of a request that was already recorded answers with what it made.
	if res, found, err := s.priorPowerChange(ctx, actor, site, in.ClientKey); err != nil {
		return PowerModeResult{}, err
	} else if found {
		return res, nil
	}

	var out PowerModeResult
	err = s.tx.WithTx(ctx, func(ctx context.Context) error {
		if err := s.repo.LockSite(ctx, siteID); err != nil {
			return err
		}
		events, err := s.repo.ActiveEvents(ctx, []string{siteID}, occurred)
		if err != nil {
			return err
		}
		values := map[domain.RegistryTrack]string{domain.TrackGenerator: mode.Generator, domain.TrackGrid: mode.Grid}
		var todo []domain.RegistryTrack
		for _, track := range powerTracksInOrder {
			if domain.StateAt(events, track, occurred).Value != values[track] {
				todo = append(todo, track)
			}
		}
		if len(todo) == 0 {
			return conflict("the site is already on %s", strings.ToLower(mode.Label))
		}
		for _, track := range todo {
			res, err := s.Record(ctx, actor, siteID, RecordInput{
				Track: track, Value: values[track], OccurredAt: &occurred, Note: in.Note, ClientKey: powerKey(in.ClientKey, track),
			})
			if err != nil {
				return err
			}
			out.Entries = append(out.Entries, res.Event)
			out.Pending = out.Pending || res.Pending
		}
		ids := make([]string, len(out.Entries))
		for i, e := range out.Entries {
			ids[i] = e.ID
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "registry.power_mode_changed", EntityType: "site", EntityID: siteID,
			Metadata: map[string]any{
				"mode": string(mode.Code), "occurred_at": occurred.UTC().Format(time.RFC3339), "entries": ids, "pending": out.Pending,
			},
		})
	})
	if err != nil {
		// Two copies of one request at the same moment: the second meets the
		// first one's entries and answers with them.
		if in.ClientKey != "" && errors.Is(err, apperrors.ErrConflict) {
			if res, found, ferr := s.priorPowerChange(ctx, actor, site, in.ClientKey); ferr == nil && found {
				return res, nil
			}
		}
		return PowerModeResult{}, err
	}
	out.Mode, err = s.currentPowerMode(ctx, site)
	return out, err
}

// priorPowerChange finds the entries an earlier copy of the request made.
func (s *RegistryService) priorPowerChange(ctx context.Context, actor domain.Actor, site domain.Site, key string) (PowerModeResult, bool, error) {
	if key == "" {
		return PowerModeResult{}, false, nil
	}
	var res PowerModeResult
	for _, track := range powerTracksInOrder {
		prior, found, err := s.repo.FindByClientKey(ctx, actor.UserID, powerKey(key, track))
		if err != nil {
			return PowerModeResult{}, false, err
		}
		if found {
			res.Entries = append(res.Entries, prior)
			res.Pending = res.Pending || prior.State == domain.EventPending
		}
	}
	if len(res.Entries) == 0 {
		return PowerModeResult{}, false, nil
	}
	res.Repeated = true
	var err error
	res.Mode, err = s.currentPowerMode(ctx, site)
	return res, true, err
}

// currentPowerMode reads what is running the site now from its two tracks.
func (s *RegistryService) currentPowerMode(ctx context.Context, site domain.Site) (PowerChoice, error) {
	now := s.clock.Now()
	events, err := s.repo.ActiveEvents(ctx, []string{site.ID}, now)
	if err != nil {
		return PowerChoice{}, err
	}
	return powerModeOf(site, events, now), nil
}

// powerModeOf reads the mode at one moment from a site's entries; the zero
// value when the registry cannot tell.
func powerModeOf(site domain.Site, events []domain.RegistryEvent, at time.Time) PowerChoice {
	g := domain.StateAt(events, domain.TrackGenerator, at)
	gr := domain.StateAt(events, domain.TrackGrid, at)
	if m, ok := site.DerivePowerMode(g.Value, gr.Value); ok {
		return powerChoice(m)
	}
	return PowerChoice{}
}
