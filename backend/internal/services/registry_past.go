package services

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
)

// PastOutageInput is an outage that is already over, entered after the fact:
// when the site went down, why, and when it came back (DECISIONS 093).
type PastOutageInput struct {
	From, To   time.Time
	ReasonCode string
	Note       string
	ClientKey  string
}

// PastOutageResult is what a past outage wrote.
type PastOutageResult struct {
	Down, Up   domain.RegistryEvent
	IncidentID string
	// Pending is set when the outage is late and waits for a supervisor; it does
	// not count until it is approved, as one decision for both entries.
	Pending  bool
	Repeated bool
}

func pastKey(key, half string) string {
	if key == "" {
		return ""
	}
	return key + ":" + half
}

// RecordPastOutage adds an outage that is already over as one DOWN and one UP,
// checked against the record as a pair, so a forgotten outage can go in before a
// later one and is decided once. Every other rule of an entry holds: permission
// and site scope, the backdating window (a late outage waits for a supervisor),
// closed months, closed days revised. Its incident is opened and restored at
// once; nobody is sent a "site down" or "site back up" alert for an outage that
// is already over.
func (s *RegistryService) RecordPastOutage(ctx context.Context, actor domain.Actor, siteID string, in PastOutageInput) (PastOutageResult, error) {
	if !actor.Can(domain.PermRegistryRecord) {
		return PastOutageResult{}, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return PastOutageResult{}, apperrors.ErrNotFound
	}
	note := strings.TrimSpace(in.Note)
	if len([]rune(note)) > maxRegistryNote {
		return PastOutageResult{}, invalid("the note can be at most %d characters", maxRegistryNote)
	}
	now := s.clock.Now()
	from, to := in.From, in.To
	switch {
	case from.IsZero() || to.IsZero():
		return PastOutageResult{}, invalid("give the time the site went down and the time it came back")
	case to.After(now.Add(time.Minute)):
		return PastOutageResult{}, invalid("the outage has to be over: its end cannot be in the future")
	case !to.After(from):
		return PastOutageResult{}, invalid("the end of the outage has to be after its start")
	case now.Sub(from) > registryLookback:
		return PastOutageResult{}, invalid("that time is too far back to enter here")
	}
	if to.After(now) {
		to = now
	}
	for _, t := range []time.Time{from, to} {
		if closed, err := s.periods.IsClosed(ctx, t); err != nil {
			return PastOutageResult{}, err
		} else if closed {
			return PastOutageResult{}, conflict("that month is closed; an administrator has to reopen it first")
		}
	}
	if in.ReasonCode == "" {
		return PastOutageResult{}, invalid("say why the site was down: choose the component and the fault")
	}
	reason, err := s.repo.Reason(ctx, in.ReasonCode)
	if err != nil || !reason.Active {
		return PastOutageResult{}, invalid("choose one of the listed faults")
	}
	if reason.NeedsNote && note == "" {
		return PastOutageResult{}, invalid("describe what happened")
	}

	if res, found, err := s.priorPastOutage(ctx, actor, in.ClientKey); err != nil || found {
		return res, err
	}

	var out PastOutageResult
	err = s.tx.WithTx(ctx, func(ctx context.Context) error {
		if err := s.repo.LockSite(ctx, siteID); err != nil {
			return err
		}
		site, err := s.sites.GetByID(ctx, siteID)
		if err != nil {
			return err
		}
		if site.Status != domain.SiteActive {
			return invalid("this site is not in service")
		}
		events, err := s.repo.ActiveEvents(ctx, []string{siteID}, from)
		if err != nil {
			return err
		}
		if msg := domain.PastOutageConflict(events, from, to, s.loc); msg != "" {
			return conflict("%s", msg)
		}
		state := domain.EventActive
		if s.rules.IsLate(from, now) && !actor.Can(domain.PermRegistryApprove) {
			state = domain.EventPending
		}
		down, err := s.repo.Insert(ctx, domain.RegistryEvent{
			SiteID: siteID, Track: domain.TrackStatus, Value: domain.StatusDown, OccurredAt: from, EnteredAt: now,
			EnteredBy: actor.UserID, ReasonCode: reason.Code, Note: note, State: state, ClientKey: pastKey(in.ClientKey, "down"),
		})
		if err != nil {
			return err
		}
		up, err := s.repo.Insert(ctx, domain.RegistryEvent{
			SiteID: siteID, Track: domain.TrackStatus, Value: domain.StatusUp, OccurredAt: to, EnteredAt: now,
			EnteredBy: actor.UserID, State: state, ClientKey: pastKey(in.ClientKey, "up"), PairID: down.ID,
		})
		if err != nil {
			return err
		}
		out = PastOutageResult{Down: down, Up: up, Pending: state == domain.EventPending}
		if state == domain.EventActive {
			if out.IncidentID, err = s.activatePastOutage(ctx, actor.UserID, site, &out.Down, &out.Up, reason); err != nil {
				return err
			}
		}
		if err := s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "registry.past_outage_recorded", EntityType: "registry_entry", EntityID: down.ID,
			Metadata: map[string]any{
				"site_id": siteID, "up_entry": up.ID, "state": string(state), "reason": reason.Code, "incident_id": out.IncidentID,
				"from": from.UTC().Format(time.RFC3339), "to": to.UTC().Format(time.RFC3339),
			},
		}); err != nil {
			return err
		}
		if state == domain.EventPending {
			s.notifyPastOutage(ctx, site, down, up, actor.UserID)
		}
		return nil
	})
	if err != nil && in.ClientKey != "" && errors.Is(err, apperrors.ErrConflict) {
		if res, found, ferr := s.priorPastOutage(ctx, actor, in.ClientKey); ferr == nil && found {
			return res, nil
		}
	}
	return out, err
}

// priorPastOutage finds the two entries an earlier copy of the request made.
func (s *RegistryService) priorPastOutage(ctx context.Context, actor domain.Actor, key string) (PastOutageResult, bool, error) {
	if key == "" {
		return PastOutageResult{}, false, nil
	}
	down, found, err := s.repo.FindByClientKey(ctx, actor.UserID, pastKey(key, "down"))
	if err != nil || !found {
		return PastOutageResult{}, false, err
	}
	up, found, err := s.repo.FindByClientKey(ctx, actor.UserID, pastKey(key, "up"))
	if err != nil || !found {
		return PastOutageResult{}, false, err
	}
	return PastOutageResult{
		Down: down, Up: up, IncidentID: down.IncidentID, Pending: down.State == domain.EventPending, Repeated: true,
	}, true, nil
}

// activatePastOutage does what a past outage that counts sets in motion: the
// registry starts on its day, its incident is opened and, from the UP beside
// it, restored, and the closed days it reaches get a new revision.
func (s *RegistryService) activatePastOutage(ctx context.Context, byID string, site domain.Site, down, up *domain.RegistryEvent, reason domain.DowntimeReason) (string, error) {
	if err := s.repo.StartRegistry(ctx, site.ID, localDay(down.OccurredAt, s.loc)); err != nil {
		return "", err
	}
	inc, _, err := s.openOutageIncident(ctx, byID, site, *down, reason)
	if err != nil {
		return "", err
	}
	down.IncidentID, up.IncidentID = inc.ID, inc.ID
	if err := s.reconcileIncidents(ctx, byID, site.ID); err != nil {
		return "", err
	}
	why := fmt.Sprintf("A past outage was added: DOWN %s to %s",
		down.OccurredAt.In(s.loc).Format("2 Jan 15:04"), up.OccurredAt.In(s.loc).Format("2 Jan 15:04"))
	return inc.ID, s.reviseClosed(ctx, byID, *down, why)
}

func (s *RegistryService) notifyPastOutage(ctx context.Context, site domain.Site, down, up domain.RegistryEvent, enteredBy string) {
	approvers, err := s.users.UsersWithPermission(ctx, domain.PermRegistryApprove, site.ID)
	if err != nil {
		return
	}
	var to []domain.User
	for _, u := range approvers {
		if u.ID != enteredBy {
			to = append(to, u)
		}
	}
	body := fmt.Sprintf("A past outage for %s is waiting for you: DOWN from %s to %s, entered %s after it began.\n\nOpen the site: %s\n",
		siteLabel(site), down.OccurredAt.In(s.loc).Format("2 Jan 2006 15:04"), up.OccurredAt.In(s.loc).Format("2 Jan 2006 15:04"),
		durationWords(down.EnteredAt.Sub(down.OccurredAt)), s.baseURL+"/sites/"+site.ID)
	_, _ = s.notifier.EnqueueFor(ctx, to, "registry.pending", "registry-pending:"+down.ID, "Past outage to approve: "+siteLabel(site), body)
}

// pastHalves puts the two halves of a past outage in order, DOWN first.
func pastHalves(a, b domain.RegistryEvent) (down, up domain.RegistryEvent) {
	if a.Value == domain.StatusDown {
		return a, b
	}
	return b, a
}

// approvePastOutage approves both halves of a late past outage as one decision.
// Called from Approve inside its transaction, with the site locked.
func (s *RegistryService) approvePastOutage(ctx context.Context, actor domain.Actor, ev, partner domain.RegistryEvent, note string) (RecordResult, error) {
	down, up := pastHalves(ev, partner)
	if partner.State != domain.EventPending {
		return RecordResult{}, conflict("the other half of this past outage is %s; reject this one instead", partner.State)
	}
	site, err := s.sites.GetByID(ctx, down.SiteID)
	if err != nil {
		return RecordResult{}, err
	}
	events, err := s.repo.ActiveEvents(ctx, []string{down.SiteID}, down.OccurredAt)
	if err != nil {
		return RecordResult{}, err
	}
	if msg := domain.PastOutageConflict(events, down.OccurredAt, up.OccurredAt, s.loc); msg != "" {
		return RecordResult{}, conflict("this past outage no longer fits the record: %s; reject it instead", msg)
	}
	now := s.clock.Now()
	for _, e := range []domain.RegistryEvent{down, up} {
		if ok, err := s.repo.Decide(ctx, e.ID, domain.EventActive, actor.UserID, strings.TrimSpace(note), now); err != nil {
			return RecordResult{}, err
		} else if !ok {
			return RecordResult{}, conflict("this entry was already decided")
		}
	}
	down.State, up.State = domain.EventActive, domain.EventActive
	down.DecidedBy, up.DecidedBy = actor.UserID, actor.UserID
	incID, err := s.activatePastOutage(ctx, down.EnteredBy, site, &down, &up, domain.DowntimeReason{})
	if err != nil {
		return RecordResult{}, err
	}
	if err := s.audit.RecordInTx(ctx, domain.AuditEvent{
		ActorID: actor.UserID, Action: "registry.approved", EntityType: "registry_entry", EntityID: down.ID,
		Metadata: map[string]any{"site_id": down.SiteID, "entered_by": down.EnteredBy, "incident_id": incID, "past_outage_up": up.ID},
	}); err != nil {
		return RecordResult{}, err
	}
	return RecordResult{Event: down, IncidentID: incID}, nil
}
