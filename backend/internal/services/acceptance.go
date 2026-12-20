package services

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
	"coloplus-backend/internal/ports"
)

// AcceptanceService runs a site's commissioning and acceptance: Coloplus
// builds and submits a dossier, the customer inspects and accepts or rejects. The
// two sides are kept apart, and only the customer's own decision counts as
// acceptance. It is reported separately from operational performance.
type AcceptanceService struct {
	acceptances ports.AcceptanceRepository
	sites       ports.SiteRepository
	users       ports.UserRepository
	tx          ports.TxManager
	audit       *AuditService
	clock       ports.Clock
	notifier    *NotificationService
	loc         *time.Location
	baseURL     string
	// escalateAfter is how long overdue before the administrators are told too.
	escalateAfter time.Duration
	// gate: a site goes live only with a voltage range and a first reading
	// (DECISIONS 099).
	gate *VoltageGate
}

func NewAcceptanceService(
	acceptances ports.AcceptanceRepository, sites ports.SiteRepository, users ports.UserRepository,
	tx ports.TxManager, audit *AuditService, clock ports.Clock, notifier *NotificationService,
	loc *time.Location, baseURL string, gate *VoltageGate,
) *AcceptanceService {
	return &AcceptanceService{
		acceptances: acceptances, sites: sites, users: users, tx: tx, audit: audit, clock: clock,
		notifier: notifier, loc: loc, baseURL: strings.TrimRight(baseURL, "/"), gate: gate,
	}
}

func (s *AcceptanceService) link(siteID string) string {
	return s.baseURL + "/sites/" + siteID + "/acceptance"
}

// AcceptanceView is a process with its history.
type AcceptanceView struct {
	Acceptance domain.Acceptance
	Events     []domain.AcceptanceEvent
}

type RequestAcceptanceInput struct {
	SiteID     string
	NextAction string
	DueAt      *time.Time
}

type ListAcceptancesInput struct {
	Stages   []domain.AcceptanceStage
	OpenOnly bool
	Overdue  bool
	Limit    int
	Offset   int
}

// loadSite hides a site from people outside their scope.
func (s *AcceptanceService) load(ctx context.Context, actor domain.Actor, siteID string, forUpdate bool) (domain.Acceptance, error) {
	if !actor.Can(domain.PermAcceptanceRead) {
		return domain.Acceptance{}, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return domain.Acceptance{}, apperrors.ErrNotFound
	}
	return s.acceptances.GetBySite(ctx, siteID, forUpdate)
}

func (s *AcceptanceService) event(actor domain.Actor, action string, a domain.Acceptance, extra map[string]any) domain.AuditEvent {
	meta := map[string]any{"site_id": a.SiteID, "stage": string(a.Stage)}
	for k, v := range extra {
		meta[k] = v
	}
	return domain.AuditEvent{ActorID: actor.UserID, Action: action, EntityType: "acceptance", EntityID: a.ID, Metadata: meta}
}

// Request starts the acceptance process for a site still pending acceptance.
func (s *AcceptanceService) Request(ctx context.Context, actor domain.Actor, in RequestAcceptanceInput) (domain.Acceptance, error) {
	if !actor.Can(domain.PermAcceptanceManage) {
		return domain.Acceptance{}, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(in.SiteID) {
		return domain.Acceptance{}, apperrors.ErrNotFound
	}
	now := s.clock.Now()
	if in.DueAt != nil && !in.DueAt.After(now) {
		return domain.Acceptance{}, invalid("the due date must be in the future")
	}
	a := domain.Acceptance{
		SiteID: in.SiteID, Responsible: domain.PartyColoplus, NextAction: strings.TrimSpace(in.NextAction),
		DueAt: in.DueAt, RequestedAt: now, CreatedBy: actor.UserID,
	}
	if a.DueAt == nil {
		a.DueAt = domain.DefaultDue(domain.StageRequested, now)
	}

	var created domain.Acceptance
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		site, err := s.sites.GetByID(ctx, in.SiteID)
		if err != nil {
			return err
		}
		if site.Status != domain.SitePendingAcceptance {
			return conflict("only a site pending acceptance can enter acceptance")
		}
		if created, err = s.acceptances.Create(ctx, a); err != nil {
			return err
		}
		if _, err := s.acceptances.AddEvent(ctx, domain.AcceptanceEvent{
			AcceptanceID: created.ID, AuthorID: actor.UserID, Party: domain.PartyColoplus,
			ToStage: domain.StageRequested, Body: "Acceptance requested", CreatedAt: now,
		}); err != nil {
			return err
		}
		return s.audit.RecordInTx(ctx, s.event(actor, "acceptance.requested", created, nil))
	})
	return created, err
}

// Get returns a site's acceptance with its history.
func (s *AcceptanceService) Get(ctx context.Context, actor domain.Actor, siteID string) (AcceptanceView, error) {
	a, err := s.load(ctx, actor, siteID, false)
	if err != nil {
		return AcceptanceView{}, err
	}
	events, err := s.acceptances.Events(ctx, a.ID)
	if err != nil {
		return AcceptanceView{}, err
	}
	return AcceptanceView{Acceptance: a, Events: events}, nil
}

// List is the commissioning backlog for the caller's scope.
func (s *AcceptanceService) List(ctx context.Context, actor domain.Actor, in ListAcceptancesInput) ([]domain.Acceptance, int, error) {
	if !actor.Can(domain.PermAcceptanceRead) {
		return nil, 0, apperrors.ErrForbidden
	}
	f := ports.AcceptanceFilter{
		AllSites: actor.AllSites, SiteIDs: actor.SiteIDList(), Stages: in.Stages, OpenOnly: in.OpenOnly,
	}
	if in.Overdue {
		now := s.clock.Now()
		f.OverdueAt = &now
	}
	f.Limit, f.Offset = Page(in.Limit, in.Offset)
	return s.acceptances.List(ctx, f)
}

// Transition moves the process along. Repeating a step that already happened
// changes nothing.
//
//	Coloplus: requested -> built -> ready for inspection (with the dossier); rejected -> built
//	Customer:   ready for inspection -> inspected | rejected; inspected -> accepted | rejected
//	Either:   hold, and resume to where it was
//
// When the customer accepts, a site still pending acceptance becomes active, which
// is what brings it into the service KPIs.
func (s *AcceptanceService) Transition(ctx context.Context, actor domain.Actor, siteID string, step domain.AcceptanceStep) (domain.Acceptance, error) {
	party, ok := domain.AcceptanceParty(actor)
	if !ok {
		return domain.Acceptance{}, apperrors.ErrForbidden
	}
	if !domain.ValidAcceptanceStage(step.To) || step.To == domain.StageRequested {
		return domain.Acceptance{}, invalid("choose a valid next stage")
	}

	var out domain.Acceptance
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		a, err := s.load(ctx, actor, siteID, true)
		if err != nil {
			return err
		}
		if a.Stage == step.To {
			out = a
			return nil
		}
		if !a.CanMove(party, step.To) {
			return conflict("an acceptance that is %s cannot move to %s by %s", stageWord(a.Stage), stageWord(step.To), party)
		}
		now := s.clock.Now()
		if problems := a.CheckStep(party, step, now); len(problems) > 0 {
			return invalidProblems(problems)
		}
		// Coloplus cannot hand a site over for inspection without its voltage
		// range, so the customer is never asked to accept one that cannot go live.
		if party == domain.PartyColoplus && step.To == domain.StageReadyForInspection {
			if _, err := s.gate.RequireRange(ctx, siteID); err != nil {
				return err
			}
		}
		from := a.Stage
		a.Apply(party, actor.UserID, step, now)
		e, err := s.acceptances.AddEvent(ctx, domain.AcceptanceEvent{
			AcceptanceID: a.ID, AuthorID: actor.UserID, Party: party, FromStage: from, ToStage: a.Stage,
			Body: strings.TrimSpace(step.Note), CreatedAt: now,
		})
		if err != nil {
			return err
		}
		if err := s.acceptances.Save(ctx, a); err != nil {
			return err
		}
		if err := s.audit.RecordInTx(ctx, s.event(actor, "acceptance."+string(a.Stage), a, map[string]any{"from": string(from)})); err != nil {
			return err
		}
		if a.Stage == domain.StageAccepted {
			if err := s.activate(ctx, actor, a, now); err != nil {
				return err
			}
		}
		out = a
		return s.notifyOtherParty(ctx, a, e)
	})
	return out, err
}

// activate brings an accepted site into service. A suspended site is left as
// it is: suspending is its own decision.
func (s *AcceptanceService) activate(ctx context.Context, actor domain.Actor, a domain.Acceptance, now time.Time) error {
	site, err := s.sites.GetByID(ctx, a.SiteID)
	if err != nil {
		return err
	}
	if site.Status != domain.SitePendingAcceptance {
		return nil
	}
	// The backstop: only the voltage range and a first reading let a site go
	// live. The customer's own acceptance is refused in plain words if it is
	// still missing, never with Coloplus's set-up detail.
	if err := s.gate.AdmitLive(ctx, a.SiteID); err != nil {
		if errors.Is(err, apperrors.ErrInvalidInput) {
			return conflict("this site cannot go live yet: Coloplus has not finished setting it up")
		}
		return err
	}
	site.Status = domain.SiteActive
	if site.CommissioningDate == nil {
		y, m, d := now.In(s.loc).Date()
		date := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
		site.CommissioningDate = &date
	}
	if err := s.sites.Update(ctx, site); err != nil {
		return err
	}
	return s.audit.RecordInTx(ctx, domain.AuditEvent{
		ActorID: actor.UserID, Action: "site.activated", EntityType: "site", EntityID: site.ID,
		Metadata: map[string]any{"site_id": site.ID, "acceptance_id": a.ID},
	})
}

// notifyOtherParty emails the other side, scoped to the site. Internal
// progress (built, or rework after a rejection) is Coloplus's own business.
func (s *AcceptanceService) notifyOtherParty(ctx context.Context, a domain.Acceptance, e domain.AcceptanceEvent) error {
	if e.ToStage == domain.StageBuilt {
		return nil
	}
	perm := domain.PermAcceptanceManage
	if e.Party == domain.PartyColoplus {
		perm = domain.PermAcceptanceReview
	}
	recipients, err := s.users.UsersWithPermission(ctx, perm, a.SiteID)
	if err != nil || len(recipients) == 0 {
		return err
	}
	site, err := s.sites.GetByID(ctx, a.SiteID)
	if err != nil {
		return err
	}
	subject, body := acceptanceEventEmail(site, e, s.link(a.SiteID))
	_, err = s.notifier.EnqueueFor(ctx, recipients, "acceptance.event", "acceptance-event:"+e.ID, subject, body)
	return err
}

// WithEscalation makes an acceptance that stays overdue for this long also go to
// the administrators, once. Zero leaves it off.
func (s *AcceptanceService) WithEscalation(after time.Duration) *AcceptanceService {
	s.escalateAfter = after
	return s
}

const acceptanceAlertLimit = 500

// AlertOverdue emails whoever the next step is waiting on, and Coloplus's
// supervisors, about every acceptance whose due time has passed. Each missed
// due time is alerted once. A hold stops the clock. It returns how many
// emails it queued.
func (s *AcceptanceService) AlertOverdue(ctx context.Context) (int, error) {
	now := s.clock.Now()
	late, _, err := s.acceptances.List(ctx, ports.AcceptanceFilter{AllSites: true, OverdueAt: &now, Limit: acceptanceAlertLimit})
	if err != nil {
		return 0, err
	}
	queued := 0
	for _, a := range late {
		if a.DueAt == nil {
			continue
		}
		site, err := s.sites.GetByID(ctx, a.SiteID)
		if err != nil {
			return queued, err
		}
		recipients, err := s.users.UsersWithPermission(ctx, domain.PermAcceptanceManage, a.SiteID)
		if err != nil {
			return queued, err
		}
		if a.Responsible == domain.PartyCustomer {
			holders, err := s.users.UsersWithPermission(ctx, domain.PermAcceptanceReview, a.SiteID)
			if err != nil {
				return queued, err
			}
			for _, u := range holders {
				recipients = appendUnique(recipients, u)
			}
		}
		subject, body := acceptanceOverdueEmail(site, a, *a.DueAt, s.loc, s.link(a.SiteID))
		key := fmt.Sprintf("acceptance-overdue:%s:%d", a.ID, a.DueAt.Unix())
		n, err := s.notifier.EnqueueFor(ctx, recipients, "acceptance.overdue", key, subject, body)
		queued += n
		if err != nil {
			return queued, err
		}
		// Overdue for a long time: the administrators are told once, whoever
		// the step is waiting on.
		if s.escalateAfter > 0 && a.DueAt.Add(s.escalateAfter).Before(now) {
			admins, err := s.users.UsersWithPermission(ctx, domain.PermRolesManage, a.SiteID)
			if err != nil {
				return queued, err
			}
			subject, body := acceptanceEscalationEmail(site, a, *a.DueAt, s.loc, s.link(a.SiteID))
			n, err := s.notifier.EnqueueFor(ctx, admins, "acceptance.escalated",
				fmt.Sprintf("acceptance-escalated:%s:%d", a.ID, a.DueAt.Unix()), subject, body)
			queued += n
			if err != nil {
				return queued, err
			}
		}
	}
	return queued, nil
}
