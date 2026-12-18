package dto

import "time"

// PerformancePreviewSiteDTO is one site's row in the monthly performance
// preview: the same figures MonthlyPerformance's CSV carries, shaped for an
// on-screen chart instead of a spreadsheet column.
type PerformancePreviewSiteDTO struct {
	SiteID              string   `json:"site_id"`
	SiteName            string   `json:"site_name"`
	Region              string   `json:"region"`
	AvailabilityPercent *float64 `json:"availability_percent"`
	IncidentsStarted    int      `json:"incidents_started"`
	GeneratorHours      float64  `json:"generator_hours"`
	SLATargetPercent    *float64 `json:"sla_target_percent,omitempty"`
	SLAStatus           string   `json:"sla_status,omitempty" example:"met"`
	BelowTarget         bool     `json:"below_target"`
	// PowerModeMinutes is how long each power mode ran in the month (grid,
	// generator, battery), read from the registry; omitted when the site has
	// no registry history in the month.
	PowerModeMinutes map[string]int `json:"power_mode_minutes,omitempty"`
}

// PerformancePreviewResponse is the monthly performance pack as JSON, for the
// Exports tab's PDF preview. It is not an export: see PreviewMonthlyPerformance.
type PerformancePreviewResponse struct {
	Month                      string                      `json:"month"`
	From                       string                      `json:"from"`
	To                         string                      `json:"to"`
	Region                     string                      `json:"region,omitempty"`
	Timezone                   string                      `json:"timezone"`
	GeneratedAt                time.Time                   `json:"generated_at"`
	SitesAssessed              int                         `json:"sites_assessed"`
	AverageAvailabilityPercent *float64                    `json:"average_availability_percent"`
	SitesBelowTarget           int                         `json:"sites_below_target"`
	IncidentsStarted           int                         `json:"incidents_started"`
	Sites                      []PerformancePreviewSiteDTO `json:"sites"`
}

// ExceptionPreviewSiteDTO is one site's row in the weekly exceptions preview.
type ExceptionPreviewSiteDTO struct {
	SiteID            string   `json:"site_id"`
	SiteName          string   `json:"site_name"`
	Region            string   `json:"region"`
	OutageMinutes     int      `json:"outage_minutes"`
	DaysWithoutReport int      `json:"days_without_report"`
	OpenIncidents     int      `json:"open_incidents"`
	OverdueIncidents  int      `json:"overdue_incidents"`
	OpenDisputes      int      `json:"open_disputes"`
	ShortOutages      int      `json:"short_outages"`
	Reasons           []string `json:"reasons"`
}

// ExceptionPreviewResponse is the weekly exceptions report as JSON, for the
// Exports tab's PDF preview. It is not an export: see PreviewWeeklyExceptions.
type ExceptionPreviewResponse struct {
	WeekStart   string                    `json:"week_start"`
	From        string                    `json:"from"`
	To          string                    `json:"to"`
	Region      string                    `json:"region,omitempty"`
	Timezone    string                    `json:"timezone"`
	GeneratedAt time.Time                 `json:"generated_at"`
	SitesInView int                       `json:"sites_in_view"`
	Sites       []ExceptionPreviewSiteDTO `json:"sites"`
}

// OpsHealthSiteDTO is one site's row in the Operations health preview
// (DECISIONS 097). Staff only: never sent to the customer role.
type OpsHealthSiteDTO struct {
	SiteID           string         `json:"site_id"`
	SiteName         string         `json:"site_name"`
	Region           string         `json:"region"`
	State            string         `json:"state"`
	LateEntries      int            `json:"late_entries"`
	Voids            int            `json:"voids"`
	SilentGapHours   float64        `json:"silent_gap_hours"`
	PowerModeMinutes map[string]int `json:"power_mode_minutes,omitempty"`
}

// OpsHealthActorCountDTO is how many times one user did something.
type OpsHealthActorCountDTO struct {
	UserID   string `json:"user_id"`
	UserName string `json:"user_name,omitempty" names:"UserID:user"`
	Count    int    `json:"count"`
}

// OpsHealthApprovalsDTO is the approvals inbox read two ways: see
// services.OpsHealthApprovals.
type OpsHealthApprovalsDTO struct {
	OpenCount           int     `json:"open_count"`
	OldestOpenHours     float64 `json:"oldest_open_hours"`
	HasDecisionCounts   bool    `json:"has_decision_counts"`
	RegistryApproved    int     `json:"registry_approved,omitempty"`
	RegistryRejected    int     `json:"registry_rejected,omitempty"`
	MaintenanceApproved int     `json:"maintenance_approved,omitempty"`
	MaintenanceRejected int     `json:"maintenance_rejected,omitempty"`
}

// OpsHealthFuelSiteDTO is one site's delivery pattern in the period.
type OpsHealthFuelSiteDTO struct {
	SiteID          string   `json:"site_id"`
	SiteName        string   `json:"site_name"`
	Deliveries      int      `json:"deliveries"`
	MeanDaysBetween *float64 `json:"mean_days_between,omitempty"`
}

// OperationsHealthPreviewResponse is the sixth preview pack as JSON
// (DECISIONS 097): late and backdated entries, voids, silent gaps and power
// mode from the registry; the approvals queue; and fuel delivery frequency.
// Staff only.
type OperationsHealthPreviewResponse struct {
	From        string                   `json:"from"`
	To          string                   `json:"to"`
	Region      string                   `json:"region,omitempty"`
	GeneratedAt time.Time                `json:"generated_at"`
	Sites       []OpsHealthSiteDTO       `json:"sites"`
	VoidsByUser []OpsHealthActorCountDTO `json:"voids_by_user,omitempty"`
	Approvals   OpsHealthApprovalsDTO    `json:"approvals"`
	Fuel        []OpsHealthFuelSiteDTO   `json:"fuel,omitempty"`
}
