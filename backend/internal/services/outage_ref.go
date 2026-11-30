package services

import (
	"context"

	"coloplus-backend/internal/domain"
	"coloplus-backend/internal/ports"
)

// outageFor checks that an incident id names a registry outage of this site
// that the customer can see in the outage list, and returns it. The same words
// answer every failure, so a customer cannot tell a real outage at a site
// outside their scope from one that does not exist.
func outageFor(ctx context.Context, lookup ports.RegistryRepository, siteID, incidentID string) (domain.OutageRef, error) {
	if lookup == nil {
		return domain.OutageRef{}, invalid("outages cannot be named here")
	}
	row, ok, err := lookup.OutageByIncident(ctx, incidentID)
	if err != nil {
		if isNotFound(err) {
			return domain.OutageRef{}, invalid("that outage is not on this site's record, or it was withdrawn")
		}
		return domain.OutageRef{}, err
	}
	if !ok || row.SiteID != siteID {
		return domain.OutageRef{}, invalid("that outage is not on this site's record, or it was withdrawn")
	}
	return domain.OutageRef{IncidentID: row.IncidentID, Number: row.Number, StartedAt: row.StartedAt, RestoredAt: row.RestoredAt}, nil
}
