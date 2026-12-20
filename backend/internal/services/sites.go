package services

import (
	"context"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
	"coloplus-backend/internal/ports"
)

// SiteService manages the site register and enforces site scope on reads.
type SiteService struct {
	sites ports.SiteRepository
	tx    ports.TxManager
	audit *AuditService
	// users lets a site created by someone who does not reach every site be
	// assigned to its creator, so they can see what they just made.
	users ports.UserRepository
	// gate is the rule that a site goes live only with a voltage range set and
	// a first reading made (DECISIONS 099).
	gate *VoltageGate
}

// WithCreatorScope assigns a new site to a creator whose reach is limited to
// the sites assigned to them. Without it a person given sites.manage through the
// roles screen would create a site they could not open.
func (s *SiteService) WithCreatorScope(users ports.UserRepository) *SiteService {
	s.users = users
	return s
}

func NewSiteService(sites ports.SiteRepository, tx ports.TxManager, audit *AuditService, gate *VoltageGate) *SiteService {
	return &SiteService{sites: sites, tx: tx, audit: audit, gate: gate}
}

// errNewSiteNotActive is the answer to a new site asked to start active. It
// starts pending acceptance and goes live once its voltage range is set.
func errNewSiteNotActive() error {
	return invalid("a new site starts as pending acceptance; set its voltage range, then it goes live through acceptance")
}

const (
	defaultFreshnessHours = 30
	fullDayEndMinute      = 24 * 60
)

// withDefaults fills the fields a site form may leave blank.
func withDefaults(s domain.Site) domain.Site {
	if s.Status == "" {
		s.Status = domain.SitePendingAcceptance
	}
	if s.ServiceStartMinute == 0 && s.ServiceEndMinute == 0 {
		s.ServiceEndMinute = fullDayEndMinute
	}
	if s.FreshnessHours == 0 {
		s.FreshnessHours = defaultFreshnessHours
	}
	return s
}

func (s *SiteService) Create(ctx context.Context, actor domain.Actor, site domain.Site) (domain.Site, error) {
	if !actor.Can(domain.PermSitesManage) {
		return domain.Site{}, apperrors.ErrForbidden
	}
	site = withDefaults(site)
	if err := site.Validate(); err != nil {
		return domain.Site{}, invalid("%s", err.Error())
	}
	if site.Status == domain.SiteActive {
		return domain.Site{}, errNewSiteNotActive()
	}

	var created domain.Site
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		var err error
		if created, err = s.sites.Create(ctx, site); err != nil {
			return err
		}
		if s.users != nil && !actor.AllSites {
			assigned, err := s.users.SiteIDsForUser(ctx, actor.UserID)
			if err != nil {
				return err
			}
			if err := s.users.SetUserSites(ctx, actor.UserID, append(assigned, created.ID)); err != nil {
				return err
			}
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "site.created", EntityType: "site", EntityID: created.ID,
			Metadata: map[string]any{"customer_site_code": created.CustomerSiteCode},
		})
	})
	return created, err
}

// Get returns a site, answering "not found" for sites outside the caller's
// scope so a guessed id reveals nothing.
func (s *SiteService) Get(ctx context.Context, actor domain.Actor, id string) (domain.Site, error) {
	if !actor.Can(domain.PermSitesRead) || !actor.CanAccessSite(id) {
		return domain.Site{}, apperrors.ErrNotFound
	}
	return s.sites.GetByID(ctx, id)
}

type ListSitesInput struct {
	Query, State, Region string
	Status               domain.SiteStatus
	Source               domain.PowerSource
	AcceptanceStage      domain.AcceptanceStage
	AssignedTo           string
	Limit, Offset        int
}

func (s *SiteService) List(ctx context.Context, actor domain.Actor, in ListSitesInput) ([]domain.Site, int, error) {
	if !actor.Can(domain.PermSitesRead) {
		return nil, 0, apperrors.ErrForbidden
	}
	if in.Status != "" && !domain.ValidSiteStatus(in.Status) {
		return nil, 0, invalid("%q is not a known site status", in.Status)
	}
	if in.Source != "" && !domain.ValidPowerSource(in.Source) {
		return nil, 0, invalid("%q is not a known power source", in.Source)
	}
	if in.AcceptanceStage != "" && !domain.ValidAcceptanceStage(in.AcceptanceStage) {
		return nil, 0, invalid("%q is not a known acceptance stage", in.AcceptanceStage)
	}
	// Who is assigned to which site is Coloplus's own information; the customer
	// cannot use it to look people up.
	if in.AssignedTo != "" && actor.Can(domain.PermPublishedRead) {
		return nil, 0, apperrors.ErrForbidden
	}
	limit, offset := Page(in.Limit, in.Offset)
	return s.sites.List(ctx, ports.SiteFilter{
		AllSites: actor.AllSites, SiteIDs: actor.SiteIDList(),
		Query: in.Query, State: in.State, Region: in.Region, Status: in.Status,
		Source: in.Source, AcceptanceStage: in.AcceptanceStage, AssignedTo: in.AssignedTo,
		Limit: limit, Offset: offset,
	})
}

// Update replaces a site's editable fields.
func (s *SiteService) Update(ctx context.Context, actor domain.Actor, id string, site domain.Site) (domain.Site, error) {
	if !actor.Can(domain.PermSitesManage) {
		return domain.Site{}, apperrors.ErrForbidden
	}
	site = withDefaults(site)
	site.ID = id
	if err := site.Validate(); err != nil {
		return domain.Site{}, invalid("%s", err.Error())
	}

	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		before, err := s.sites.GetByID(ctx, id)
		if err != nil {
			return err
		}
		// Becoming active needs the voltage range and a first reading.
		if site.Status == domain.SiteActive && before.Status != domain.SiteActive {
			if err := s.gate.AdmitLive(ctx, id); err != nil {
				return err
			}
		}
		if err := s.sites.Update(ctx, site); err != nil {
			return err
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "site.updated", EntityType: "site", EntityID: id,
			Metadata: map[string]any{"status": string(site.Status)},
		})
	})
	if err != nil {
		return domain.Site{}, err
	}
	return s.sites.GetByID(ctx, id)
}
