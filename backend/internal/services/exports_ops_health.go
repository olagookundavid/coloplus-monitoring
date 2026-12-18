package services

import (
	"context"
	"sort"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
)

// OpsHealthSite is one site's registry-health figures for the period.
type OpsHealthSite struct {
	Site domain.Site
	// LateEntries counts active status/generator/grid entries entered more
	// than the registry's own backdating window after they happened.
	LateEntries int
	Voids       int
	// SilentGapHours is the longest stretch with no status entry at all
	// (domain.LongestGapHours): a long one could just as well hide an
	// outage nobody recorded, not only a quiet, healthy site.
	SilentGapHours float64
	// PowerModeMinutes is nil when the site has no registry history in the
	// period.
	PowerModeMinutes map[domain.PowerSource]int
}

// OpsHealthActorCount is how many times one user did something; named at the
// transport layer, where names are resolved in a batch (DECISIONS 070).
type OpsHealthActorCount struct {
	UserID string
	Count  int
}

// OpsHealthApprovals reads the approvals inbox two ways: the open queue's
// volume and ageing come from the live inbox (ApprovalService.Inbox, scoped
// to what the actor may decide, always available), while decided counts for
// the period come from the audit log and are left zero, not guessed, when
// the actor holds no audit.read (HasDecisionCounts says which).
type OpsHealthApprovals struct {
	OpenCount           int
	OldestOpenHours     float64
	HasDecisionCounts   bool
	RegistryApproved    int
	RegistryRejected    int
	MaintenanceApproved int
	MaintenanceRejected int
}

// OpsHealthFuelSite is one site's delivery pattern in the period.
type OpsHealthFuelSite struct {
	SiteID, SiteName string
	Deliveries       int
	// MeanDaysBetween is nil with fewer than two deliveries in the period:
	// one delivery has no gap to measure.
	MeanDaysBetween *float64
}

// OperationsHealth is the sixth preview pack (DECISIONS 097): the parts of
// the pasted analytics heuristics that fit none of the other five packs.
// Staff only -- gated in PreviewOperationsHealth, never offered to the
// customer role.
type OperationsHealth struct {
	From, To    time.Time
	Region      string
	GeneratedAt time.Time
	Sites       []OpsHealthSite
	// VoidsByUser is nil when the actor holds no audit.read -- the voiding
	// user is audit-trail content, not read back off the registry entry
	// itself for anyone who asks.
	VoidsByUser []OpsHealthActorCount
	Approvals   OpsHealthApprovals
	Fuel        []OpsHealthFuelSite
}

const opsHealthAuditPage = 200

// PreviewOperationsHealth composes the Operations health preview: staff only,
// 403 for the customer role even though it asks nothing else of PermPublishedRead.
func (s *ExportService) PreviewOperationsHealth(ctx context.Context, actor domain.Actor, from, to time.Time, region string) (OperationsHealth, error) {
	if !actor.Can(domain.PermExportsCreate) || actor.Can(domain.PermPublishedRead) {
		return OperationsHealth{}, apperrors.ErrForbidden
	}
	if _, err := s.checkRange(from, to); err != nil {
		return OperationsHealth{}, err
	}
	sites, err := s.scopedSites(ctx, actor, nil, region)
	if err != nil {
		return OperationsHealth{}, err
	}
	ids := make([]string, len(sites))
	for i, site := range sites {
		ids[i] = site.ID
	}
	// AllEvents is exclusive of its upper bound; to cover the whole last day
	// the window ends at the start of the day after.
	upper := to.AddDate(0, 0, 1)

	out := OperationsHealth{From: from, To: to, Region: region, GeneratedAt: s.clock.Now()}

	if s.registry != nil {
		if err := s.addRegistryFigures(ctx, actor, &out, sites, ids, from, upper); err != nil {
			return OperationsHealth{}, err
		}
	}
	if s.approvals != nil {
		if err := s.addApprovalQueue(ctx, actor, &out); err != nil {
			return OperationsHealth{}, err
		}
	}
	if actor.Can(domain.PermAuditRead) {
		if err := s.addApprovalDecisions(ctx, actor, &out, from, upper); err != nil {
			return OperationsHealth{}, err
		}
	}
	if s.fuel != nil {
		if err := s.addFuelDeliveries(ctx, &out, sites, ids, from, upper); err != nil {
			return OperationsHealth{}, err
		}
	}
	return out, nil
}

func (s *ExportService) addRegistryFigures(ctx context.Context, actor domain.Actor, out *OperationsHealth, sites []domain.Site, ids []string, from, upper time.Time) error {
	events, err := s.registry.AllEvents(ctx, ids, from, upper)
	if err != nil {
		return err
	}
	bySite := map[string][]domain.RegistryEvent{}
	for _, e := range events {
		bySite[e.SiteID] = append(bySite[e.SiteID], e)
	}
	voidsByUser := map[string]int{}
	hasAuditAccess := actor.Can(domain.PermAuditRead)
	for _, site := range sites {
		list := bySite[site.ID]
		row := OpsHealthSite{Site: site, SilentGapHours: domain.LongestGapHours(list, from, upper)}
		for _, e := range list {
			switch {
			case e.State == domain.EventVoided:
				row.Voids++
				if hasAuditAccess {
					voidsByUser[e.VoidedBy]++
				}
			case e.State == domain.EventActive && e.EnteredAt.Sub(e.OccurredAt) > s.registryRules.BackdateWindow:
				row.LateEntries++
			}
		}
		if modes := domain.PowerModeMinutes(list, site, from, upper); len(modes) > 0 {
			row.PowerModeMinutes = modes
		}
		out.Sites = append(out.Sites, row)
	}
	if hasAuditAccess {
		for userID, n := range voidsByUser {
			out.VoidsByUser = append(out.VoidsByUser, OpsHealthActorCount{UserID: userID, Count: n})
		}
		sort.Slice(out.VoidsByUser, func(i, j int) bool { return out.VoidsByUser[i].Count > out.VoidsByUser[j].Count })
	}
	return nil
}

func (s *ExportService) addApprovalQueue(ctx context.Context, actor domain.Actor, out *OperationsHealth) error {
	inbox, err := s.approvals.Inbox(ctx, actor, "", "")
	if err != nil {
		return err
	}
	out.Approvals.OpenCount = len(inbox)
	now := s.clock.Now()
	for _, item := range inbox {
		if age := now.Sub(item.At).Hours(); age > out.Approvals.OldestOpenHours {
			out.Approvals.OldestOpenHours = age
		}
	}
	return nil
}

// addApprovalDecisions counts registry and maintenance approve/reject
// decisions in the period from the audit log -- the two approval kinds with
// one stable action name per decision (daily-report approvals and incident
// corrections are not covered; see DECISIONS 097).
func (s *ExportService) addApprovalDecisions(ctx context.Context, actor domain.Actor, out *OperationsHealth, from, upper time.Time) error {
	out.Approvals.HasDecisionCounts = true
	count := func(action string) (int, error) {
		_, total, err := s.audit.Search(ctx, actor, SearchAuditInput{Action: action, From: &from, To: &upper, Limit: opsHealthAuditPage})
		return total, err
	}
	var err error
	if out.Approvals.RegistryApproved, err = count("registry.approved"); err != nil {
		return err
	}
	if out.Approvals.RegistryRejected, err = count("registry.rejected"); err != nil {
		return err
	}
	if out.Approvals.MaintenanceApproved, err = count("maintenance.approved"); err != nil {
		return err
	}
	if out.Approvals.MaintenanceRejected, err = count("maintenance.rejected"); err != nil {
		return err
	}
	return nil
}

func (s *ExportService) addFuelDeliveries(ctx context.Context, out *OperationsHealth, sites []domain.Site, ids []string, from, upper time.Time) error {
	live, err := s.fuel.ListLive(ctx, ids)
	if err != nil {
		return err
	}
	for _, site := range sites {
		var deliveries []domain.FuelEntry
		for _, e := range live[site.ID] {
			if e.Kind == domain.FuelDelivery && !e.OccurredAt.Before(from) && e.OccurredAt.Before(upper) {
				deliveries = append(deliveries, e)
			}
		}
		if len(deliveries) == 0 {
			continue
		}
		row := OpsHealthFuelSite{SiteID: site.ID, SiteName: site.Name, Deliveries: len(deliveries)}
		if len(deliveries) > 1 {
			span := deliveries[len(deliveries)-1].OccurredAt.Sub(deliveries[0].OccurredAt).Hours() / 24
			mean := span / float64(len(deliveries)-1)
			row.MeanDaysBetween = &mean
		}
		out.Fuel = append(out.Fuel, row)
	}
	return nil
}
