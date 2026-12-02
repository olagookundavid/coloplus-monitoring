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

// A pending confirmation (DECISIONS 088) is a status entry that says a sign of an
// outage was seen but the site is not yet confirmed DOWN. It is not an outage: no
// incident, no alert and no downtime minutes, and every figure counts it as up.
// It ends in one of two ways. Confirmed: someone gives the real cause, which adds
// a DOWN entry at the same moment the pending one was made (so the downtime runs
// from when it was first marked) and does everything a DOWN does. Cleared: an
// ordinary UP entry. The pending entry itself stays on the record as history.

// ConfirmInput is the cause given when a pending confirmation is confirmed.
type ConfirmInput struct {
	ReasonCode string
	Note       string
	// GeneratorRunning has the same meaning as on a DOWN entry.
	GeneratorRunning *bool
	ClientKey        string
}

// Confirm completes a pending confirmation: it adds the DOWN entry, with its
// cause, at the moment the pending one was made, opens the incident, tells the
// people chosen for the site and revises any closed day it reaches, all in one
// transaction. It is not held to the backdating window, because the time was
// already accepted when the pending entry was made.
func (s *RegistryService) Confirm(ctx context.Context, actor domain.Actor, pendingID string, in ConfirmInput) (RecordResult, error) {
	if !actor.Can(domain.PermRegistryRecord) {
		return RecordResult{}, apperrors.ErrForbidden
	}
	note := strings.TrimSpace(in.Note)
	if len([]rune(note)) > maxRegistryNote {
		return RecordResult{}, invalid("the note can be at most %d characters", maxRegistryNote)
	}
	if in.ReasonCode == "" {
		return RecordResult{}, invalid("say why the site is down: choose the component and the fault")
	}
	reason, err := s.repo.Reason(ctx, in.ReasonCode)
	if err != nil || !reason.Active {
		return RecordResult{}, invalid("choose one of the listed faults")
	}
	if reason.NeedsNote && note == "" {
		return RecordResult{}, invalid("describe what happened")
	}
	if in.ClientKey != "" {
		if prior, found, err := s.repo.FindByClientKey(ctx, actor.UserID, in.ClientKey); err != nil {
			return RecordResult{}, err
		} else if found {
			return RecordResult{Event: prior, IncidentID: prior.IncidentID, Repeated: true}, nil
		}
	}

	var out RecordResult
	err = s.tx.WithTx(ctx, func(ctx context.Context) error {
		pend, err := s.repo.GetEvent(ctx, pendingID, true)
		if err != nil {
			return err
		}
		if !actor.CanAccessSite(pend.SiteID) {
			return apperrors.ErrNotFound
		}
		if pend.Track != domain.TrackStatus || pend.Value != domain.StatusPendingConfirmation {
			return conflict("this entry is not a pending confirmation")
		}
		if pend.State == domain.EventPending {
			return conflict("this pending confirmation is itself waiting for a supervisor's approval; it can be confirmed once it is approved")
		}
		if pend.State != domain.EventActive {
			return conflict("this entry is already %s", pend.State)
		}
		if closed, err := s.periods.IsClosed(ctx, pend.OccurredAt); err != nil {
			return err
		} else if closed {
			return conflict("that month is closed; an administrator has to reopen it first")
		}
		if err := s.repo.LockSite(ctx, pend.SiteID); err != nil {
			return err
		}
		site, err := s.sites.GetByID(ctx, pend.SiteID)
		if err != nil {
			return err
		}
		if site.Status != domain.SiteActive {
			return invalid("this site is not in service")
		}
		now := s.clock.Now()
		events, err := s.repo.ActiveEvents(ctx, []string{pend.SiteID}, pend.OccurredAt)
		if err != nil {
			return err
		}
		if cur := domain.StateAt(events, domain.TrackStatus, now); cur.Event == nil || cur.Event.ID != pend.ID {
			return conflict("the site's status has changed since this was marked; it can no longer be confirmed")
		}

		ev, err := s.repo.Insert(ctx, domain.RegistryEvent{
			SiteID: pend.SiteID, Track: domain.TrackStatus, Value: domain.StatusDown, OccurredAt: pend.OccurredAt,
			EnteredAt: now, EnteredBy: actor.UserID, ReasonCode: in.ReasonCode, Note: note,
			State: domain.EventActive, ClientKey: in.ClientKey,
		})
		if err != nil {
			return err
		}
		out = RecordResult{Event: ev, confirmedAfter: now.Sub(pend.OccurredAt)}
		if err := s.afterActive(ctx, actor.UserID, site, &out, in.GeneratorRunning, reason); err != nil {
			return err
		}
		if err := s.reconcileIncidents(ctx, actor.UserID, pend.SiteID); err != nil {
			return err
		}
		if err := s.reviseClosed(ctx, actor.UserID, ev, "A pending confirmation was confirmed as DOWN: "+s.entryWords(ev)); err != nil {
			return err
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "registry.confirmed", EntityType: "registry_entry", EntityID: ev.ID,
			Metadata: map[string]any{
				"site_id": pend.SiteID, "pending_entry_id": pend.ID, "reason": in.ReasonCode, "incident_id": out.IncidentID,
				"occurred_at":      pend.OccurredAt.UTC().Format(time.RFC3339),
				"pending_minutes":  int(now.Sub(pend.OccurredAt) / time.Minute),
				"pending_entry_by": pend.EnteredBy,
			},
		})
	})
	if err != nil && in.ClientKey != "" && errors.Is(err, apperrors.ErrConflict) {
		if prior, found, ferr := s.repo.FindByClientKey(ctx, actor.UserID, in.ClientKey); ferr == nil && found {
			return RecordResult{Event: prior, IncidentID: prior.IncidentID, Repeated: true}, nil
		}
	}
	return out, err
}

// clearsPendingConfirmation reports whether an UP entry follows a pending
// confirmation (so it ends no outage).
func (s *RegistryService) clearsPendingConfirmation(ctx context.Context, up domain.RegistryEvent) (bool, error) {
	events, err := s.repo.ActiveEvents(ctx, []string{up.SiteID}, up.OccurredAt.Add(-registryLookback))
	if err != nil {
		return false, err
	}
	others := events[:0:0]
	for _, e := range events {
		if e.ID != up.ID {
			others = append(others, e)
		}
	}
	return domain.StateAt(others, domain.TrackStatus, up.OccurredAt).Value == domain.StatusPendingConfirmation, nil
}

// confirmedLine says in an alert how long the site waited before it was
// confirmed DOWN; empty for a DOWN entered straight away.
func confirmedLine(after time.Duration) string {
	if after <= 0 {
		return ""
	}
	return fmt.Sprintf("\nIt was first marked pending confirmation, and confirmed as DOWN %s later.\n", durationWords(after))
}

// entryValueWords says an entry's value in capitals for an email or a title:
// UP, DOWN, PENDING CONFIRMATION.
func entryValueWords(value string) string {
	return strings.ToUpper(strings.ReplaceAll(value, "_", " "))
}
