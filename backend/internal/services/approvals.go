package services

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"coloplus-backend/internal/domain"
	"coloplus-backend/internal/ports"
)

// Approval kinds, one for each second-person decision the app asks for.
const (
	ApprovalReport      = "daily_report"
	ApprovalCorrection  = "report_correction"
	ApprovalRegistry    = "registry_entry"
	ApprovalRestoration = "restoration"
	ApprovalMaintenance = "maintenance"
)

// ApprovalItem is one thing waiting for the person's decision.
type ApprovalItem struct {
	Kind   string
	ID     string
	SiteID string
	Title  string
	Detail string
	// By is who made or asked for it; At is when. It is the person who may not
	// decide it themselves.
	By string
	At time.Time
	// CanDecide is false when the person may not decide this one, for example
	// because they made it. It is shown, not hidden, so the list is honest.
	CanDecide bool
}

// ApprovalService gathers every second-person decision into one list. It decides
// nothing: each item is decided through the endpoint of its own kind, with that
// kind's own rules.
type ApprovalService struct {
	reports     ports.ReportRepository
	incidents   ports.IncidentRepository
	maintenance ports.MaintenanceRepository
	registry    ports.RegistryRepository
	sites       ports.SiteRepository
}

func NewApprovalService(reports ports.ReportRepository, incidents ports.IncidentRepository, maintenance ports.MaintenanceRepository,
	registry ports.RegistryRepository, sites ports.SiteRepository) *ApprovalService {
	return &ApprovalService{reports: reports, incidents: incidents, maintenance: maintenance, registry: registry, sites: sites}
}

const approvalLimit = 200

// Inbox lists what is waiting for the person, oldest first. Each kind appears
// only to people who may decide it, within their sites. kind and siteID narrow it.
func (s *ApprovalService) Inbox(ctx context.Context, actor domain.Actor, kind, siteID string) ([]ApprovalItem, error) {
	scopeIDs, all := actor.SiteIDList(), actor.AllSites
	if siteID != "" {
		if !actor.CanAccessSite(siteID) {
			return nil, nil
		}
		scopeIDs, all = []string{siteID}, false
	}
	want := func(k string) bool { return kind == "" || kind == k }
	var out []ApprovalItem

	if actor.Can(domain.PermReportsReview) && (want(ApprovalReport) || want(ApprovalCorrection)) {
		list, _, err := s.reports.List(ctx, ports.ReportFilter{
			AllSites: all, SiteIDs: scopeIDs, Statuses: []domain.ReportStatus{domain.ReportSubmitted}, Limit: approvalLimit,
		})
		if err != nil {
			return nil, err
		}
		for _, r := range list {
			if r.Source == domain.SourceRegistry {
				continue // registry days close themselves; nobody approves them
			}
			k := ApprovalReport
			title := "Daily report " + r.Date.Format("2 Jan 2006")
			if r.SupersedesID != "" {
				k, title = ApprovalCorrection, "Correction of the report for "+r.Date.Format("2 Jan 2006")
			}
			if !want(k) {
				continue
			}
			at := r.Date
			if r.SubmittedAt != nil {
				at = *r.SubmittedAt
			}
			out = append(out, ApprovalItem{
				Kind: k, ID: r.ID, SiteID: r.SiteID, Title: title, Detail: strings.TrimSpace(r.CorrectionReason),
				By: r.AuthorID, At: at, CanDecide: r.AuthorID != actor.UserID,
			})
		}
	}

	if actor.Can(domain.PermRegistryApprove) && want(ApprovalRegistry) {
		list, err := s.registry.PendingEvents(ctx, all, scopeIDs, approvalLimit)
		if err != nil {
			return nil, err
		}
		// A past outage is one decision: its UP half is shown with its DOWN, not
		// as an item of its own (DECISIONS 093).
		ups := map[string]domain.RegistryEvent{}
		for _, e := range list {
			if e.PairID != "" {
				ups[e.PairID] = e
			}
		}
		for _, e := range list {
			if e.PairID != "" {
				continue
			}
			item := ApprovalItem{
				Kind: ApprovalRegistry, ID: e.ID, SiteID: e.SiteID,
				Title:  fmt.Sprintf("Late entry: %s %s", e.Track, entryValueWords(e.Value)),
				Detail: fmt.Sprintf("happened %s, entered %s", e.OccurredAt.Format(time.RFC3339), e.EnteredAt.Format(time.RFC3339)),
				By:     e.EnteredBy, At: e.EnteredAt, CanDecide: e.EnteredBy != actor.UserID,
			}
			if up, ok := ups[e.ID]; ok {
				item.Title = "Past outage: DOWN, then UP"
				item.Detail = fmt.Sprintf("down %s, up %s, entered %s", e.OccurredAt.Format(time.RFC3339),
					up.OccurredAt.Format(time.RFC3339), e.EnteredAt.Format(time.RFC3339))
			}
			out = append(out, item)
		}
	}

	if actor.Can(domain.PermIncidentsManage) && want(ApprovalRestoration) {
		list, _, err := s.incidents.List(ctx, ports.IncidentFilter{
			AllSites: all, SiteIDs: scopeIDs, Statuses: []domain.IncidentStatus{domain.IncidentRestored}, Limit: approvalLimit,
		})
		if err != nil {
			return nil, err
		}
		for _, i := range list {
			at := i.UpdatedAt
			if i.RestoredAt != nil {
				at = *i.RestoredAt
			}
			out = append(out, ApprovalItem{
				Kind: ApprovalRestoration, ID: i.ID, SiteID: i.SiteID, Title: "Confirm restoration: " + i.Title,
				By: i.RestoredBy, At: at, CanDecide: i.RestoredBy != actor.UserID,
			})
		}
	}

	if actor.Can(domain.PermMaintenanceApprove) && want(ApprovalMaintenance) {
		list, _, err := s.maintenance.List(ctx, ports.MaintenanceFilter{
			AllSites: all, SiteIDs: scopeIDs, Status: domain.MaintenanceRequested, Limit: approvalLimit,
		})
		if err != nil {
			return nil, err
		}
		for _, w := range list {
			out = append(out, ApprovalItem{
				Kind: ApprovalMaintenance, ID: w.ID, SiteID: w.SiteID, Title: "Planned maintenance: " + w.Reason,
				By: w.RequestedBy, At: w.RequestedAt, CanDecide: w.RequestedBy != actor.UserID,
			})
		}
	}

	sort.SliceStable(out, func(i, j int) bool { return out[i].At.Before(out[j].At) })
	return out, nil
}
