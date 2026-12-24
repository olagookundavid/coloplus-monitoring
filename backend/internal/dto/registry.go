package dto

import "time"

// DowntimeReasonDTO is one choice in the list shown when a site is marked down:
// the component, then the fault.
type DowntimeReasonDTO struct {
	Code             string `json:"code" example:"rect_tripped"`
	Component        string `json:"component" example:"rectifier"`
	Subgroup         string `json:"subgroup,omitempty" example:"Mechanical"`
	Label            string `json:"label" example:"Rectifier tripped"`
	NeedsNote        bool   `json:"needs_note"`
	IncidentCategory string `json:"incident_category" example:"rectifier_fault"`
	Active           bool   `json:"active"`
}

// RegistryReasonDTO says why a site is down. The customer gets the component
// and its name only.
type RegistryReasonDTO struct {
	Code      string `json:"code,omitempty"`
	Component string `json:"component"`
	Subgroup  string `json:"subgroup,omitempty"`
	Label     string `json:"label"`
	// Fault is the same words as Label, kept as the name the screens use.
	Fault string `json:"fault,omitempty"`
	Note  string `json:"note,omitempty"`
}

// IncidentRefDTO points at an incident with its reference and title.
type IncidentRefDTO struct {
	ID    string `json:"id"`
	Label string `json:"label,omitempty" names:"ID:incident"`
}

// AboutOutageDTO is the registry outage a dispute or ticket is about, as the
// customer sees it in the outage list: the reference and the times, nothing
// about the cause beyond that list.
type AboutOutageDTO struct {
	IncidentID string     `json:"incident_id"`
	Ref        string     `json:"ref" example:"INC-000123"`
	StartedAt  time.Time  `json:"started_at"`
	RestoredAt *time.Time `json:"restored_at,omitempty"`
}

// RegistryEventRequest records one change on a site.
type RegistryEventRequest struct {
	// Track is status, generator or grid; Value is up or down, running or
	// stopped, on or off.
	Track string `json:"track" example:"status"`
	Value string `json:"value" example:"down"`
	// OccurredAt is when it happened; now when left out. More than the
	// backdating window ago, a supervisor has to approve it.
	OccurredAt *time.Time `json:"occurred_at,omitempty"`
	// ReasonCode is required with a DOWN entry, from GET /downtime-reasons.
	ReasonCode string `json:"reason_code,omitempty"`
	Note       string `json:"note,omitempty"`
	// GeneratorRunning, with a DOWN entry, records whether the generator is
	// still running.
	GeneratorRunning *bool `json:"generator_running,omitempty"`
	// ClientKey makes a retry safe: the same key returns the same entry.
	ClientKey string `json:"client_key,omitempty"`
}

// RegistryDecisionRequest carries the note on approving, rejecting or voiding.
// It is required to reject and to void.
type RegistryDecisionRequest struct {
	Reason string `json:"reason,omitempty"`
}

// RegistryEventDTO is one entry in a site's record.
type RegistryEventDTO struct {
	ID         string    `json:"id"`
	SiteID     string    `json:"site_id"`
	Track      string    `json:"track"`
	Value      string    `json:"value"`
	OccurredAt time.Time `json:"occurred_at"`
	EnteredAt  time.Time `json:"entered_at"`
	// EnteredBy and the decisions are Coloplus-only.
	EnteredBy     string             `json:"entered_by,omitempty"`
	EnteredByName string             `json:"entered_by_name,omitempty" names:"EnteredBy:user"`
	Reason        *RegistryReasonDTO `json:"reason,omitempty"`
	Note          string             `json:"note,omitempty"`
	// State is active, pending_approval, rejected or voided.
	State         string          `json:"state" example:"active"`
	DecidedBy     string          `json:"decided_by,omitempty"`
	DecidedByName string          `json:"decided_by_name,omitempty" names:"DecidedBy:user"`
	DecisionNote  string          `json:"decision_note,omitempty"`
	VoidedBy      string          `json:"voided_by,omitempty"`
	VoidedByName  string          `json:"voided_by_name,omitempty" names:"VoidedBy:user"`
	VoidReason    string          `json:"void_reason,omitempty"`
	IncidentID    string          `json:"incident_id,omitempty"`
	Incident      *IncidentRefDTO `json:"incident,omitempty"`
	// PairID is set on the UP half of a past outage: the DOWN entered with it.
	// The two are approved, rejected and voided together.
	PairID string `json:"pair_id,omitempty"`
}

// PastOutageRequest is an outage that is already over (DECISIONS 093).
type PastOutageRequest struct {
	// From is when the site went down, To when it came back (RFC 3339). To cannot
	// be in the future, and From has to be within the backdating limit.
	From       time.Time `json:"from"`
	To         time.Time `json:"to"`
	ReasonCode string    `json:"reason_code" example:"grid_outage"`
	Note       string    `json:"note,omitempty"`
	// ClientKey is optional: send the same value on a retry to get the same entries back.
	ClientKey string `json:"client_key,omitempty"`
}

// PastOutageResponse is the two entries a past outage wrote.
type PastOutageResponse struct {
	Down RegistryEventDTO `json:"down"`
	Up   RegistryEventDTO `json:"up"`
	// Incident is the incident opened and restored for it; empty while it waits.
	Incident *IncidentRefDTO `json:"incident,omitempty"`
	// Pending is set when the outage is late and waits for a supervisor's approval.
	Pending  bool `json:"pending"`
	Repeated bool `json:"repeated,omitempty"`
}

// RegistryRecordResponse says what a change did.
type RegistryRecordResponse struct {
	Event RegistryEventDTO `json:"event"`
	// GeneratorEvent is the generator entry made beside a DOWN entry.
	GeneratorEvent *RegistryEventDTO `json:"generator_event,omitempty"`
	// Incident is the incident a DOWN entry opened or an UP entry restored.
	Incident *IncidentRefDTO `json:"incident,omitempty"`
	// Pending is true when the entry waits for a supervisor's approval.
	Pending bool `json:"pending"`
	// Repeated is true when the same client_key had already been recorded.
	Repeated bool `json:"repeated,omitempty"`
}

// RegistryFiguresDTO are the numbers for a day or for today so far.
type RegistryFiguresDTO struct {
	DowntimeMinutes int `json:"downtime_minutes"`
	Outages         int `json:"outages"`
	// MttrMinutes is the mean whole duration (DOWN entry to UP entry) of the
	// outages restored in the window; null while none has been. An outage still
	// down is not restored and is left out of it, so one restored outage makes
	// MTTR equal to that outage's own time down.
	MttrMinutes *float64 `json:"mttr_minutes"`
	// RestoredOutages were restored in the window; OpenOutages were still down
	// at its end. They add up to outages.
	RestoredOutages     int      `json:"restored_outages"`
	OpenOutages         int      `json:"open_outages"`
	AvailabilityPercent *float64 `json:"availability_percent"`
	// AssumedMinutes is up time nobody entered, shown as assumed, never confirmed.
	AssumedMinutes int `json:"assumed_minutes"`
}

// RegistryStatusSpanDTO is one stretch of a site's status: [from, to).
type RegistryStatusSpanDTO struct {
	Value string    `json:"value" example:"up"`
	From  time.Time `json:"from"`
	To    time.Time `json:"to"`
}

// RegistryBoardSiteDTO is one site on the board.
type RegistryBoardSiteDTO struct {
	SiteID   string `json:"site_id"`
	SiteName string `json:"site_name"`
	TenantID string `json:"tenant_id"`
	State    string `json:"state"`
	// Status is up, down or pending_confirmation (a sign of an outage not yet
	// confirmed: not down, counted as up, until confirmed with the cause or
	// cleared). StatusBasis is entered when someone entered a status today,
	// otherwise assumed.
	Status      string             `json:"status" example:"down"`
	StatusSince *time.Time         `json:"status_since"`
	StatusBasis string             `json:"status_basis" example:"entered"`
	Reason      *RegistryReasonDTO `json:"reason"`
	// Incident (with its title) is for Coloplus staff. A customer gets only the
	// outage's reference: the title can name the fault, which the customer is not shown.
	Incident       *IncidentRefDTO `json:"incident"`
	IncidentID     string          `json:"incident_id,omitempty"`
	IncidentRef    string          `json:"incident_ref,omitempty" names:"IncidentID:incident_ref"`
	Generator      *string         `json:"generator"`
	GeneratorSince *time.Time      `json:"generator_since"`
	Grid           *string         `json:"grid"`
	GridSince      *time.Time      `json:"grid_since"`
	// PowerMode is what is running the site now (grid, generator, battery),
	// read from the generator and grid; null when it cannot be told. PowerSources
	// are the choices "Change power mode" offers. Both come to whoever holds
	// registry.detail.
	PowerMode    *PowerChoiceDTO  `json:"power_mode"`
	PowerSources []PowerChoiceDTO `json:"power_sources"`
	Fuel         *RegistryFuelDTO `json:"fuel"`
	// Power is the last generated five-minute kW reading, for registry.detail.
	Power *RegistryPowerDTO  `json:"power"`
	Today RegistryFiguresDTO `json:"today"`
	// TodayStatus is today so far, from local midnight to as_of, as
	// consecutive stretches of the status (up, down or pending_confirmation):
	// what the board's bar of the day draws. Every role gets it.
	TodayStatus []RegistryStatusSpanDTO `json:"today_status"`
	// Live is always true on the board: today is live and not yet approved.
	Live           bool `json:"live"`
	PendingEntries int  `json:"pending_entries"`
	CanChange      bool `json:"can_change"`
	// ConfirmEntryID is the pending entry to confirm while the status is
	// pending_confirmation (POST /registry/events/{id}/confirm).
	ConfirmEntryID string `json:"confirm_entry_id,omitempty"`
	// TrackedUntil is where the site was last checked in to (DECISIONS 106): when
	// someone last vouched for it being up. Coloplus staff only.
	TrackedUntil *time.Time `json:"tracked_until,omitempty"`
	// CheckinDueAt is when the next update is due: tracked_until plus the
	// longest acceptable gap. Past it, the site is overdue for a check-in.
	// Coloplus staff only.
	CheckinDueAt *time.Time `json:"checkin_due_at,omitempty"`
}

// RegistryFuelDTO is the site's estimated tank level, Coloplus-only.
type RegistryFuelDTO struct {
	Litres          float64  `json:"litres"`
	HoursLeft       *float64 `json:"hours_left"`
	ThresholdLitres *float64 `json:"threshold_litres"`
	Low             bool     `json:"low"`
	Basis           string   `json:"basis" example:"estimate"`
}

// RegistryPowerDTO is the last kW reading. kw and amps are null while the site is
// down. It is always generated, never metered (DECISIONS 101). interval_minutes
// is how long the reading stands for (15, 60 or 1440).
type RegistryPowerDTO struct {
	At              time.Time `json:"at"`
	IntervalMinutes int       `json:"interval_minutes" example:"15"`
	Period          string    `json:"period" example:"peak"`
	KW              *float64  `json:"kw"`
	Amps            *float64  `json:"amps"`
	Source          string    `json:"source" example:"generated"`
}

// RegistrySummaryDTO feeds the tiles above the board.
type RegistrySummaryDTO struct {
	Up   int `json:"up"`
	Down int `json:"down"`
	// PendingConfirmation counts sites with an unconfirmed sign of an outage;
	// they are in neither up nor down.
	PendingConfirmation  int `json:"pending_confirmation"`
	GeneratorsRunning    int `json:"generators_running"`
	LowFuel              int `json:"low_fuel"`
	DowntimeMinutesToday int `json:"downtime_minutes_today"`
}

// RegistryBoardResponse is the registry's home page: every site the person can
// see, the ones that are down first.
type RegistryBoardResponse struct {
	AsOf    time.Time              `json:"as_of"`
	Summary RegistrySummaryDTO     `json:"summary"`
	Sites   []RegistryBoardSiteDTO `json:"sites"`
}

// RegistrySegmentDTO is a stretch of one track inside a day.
type RegistrySegmentDTO struct {
	Track      string             `json:"track" example:"status"`
	Value      string             `json:"value"`
	From       time.Time          `json:"from"`
	To         time.Time          `json:"to"`
	Assumed    bool               `json:"assumed"`
	Reason     *RegistryReasonDTO `json:"reason,omitempty"`
	IncidentID string             `json:"incident_id,omitempty"`
}

// RegistryHourDTO is one hour of a day: UP, DOWN or mixed.
type RegistryHourDTO struct {
	Hour        int    `json:"hour"`
	Status      string `json:"status" example:"up"`
	DownMinutes int    `json:"down_minutes"`
}

// RegistryReportDTO points at the day's report.
type RegistryReportDTO struct {
	ID     string `json:"id"`
	Status string `json:"status"`
	// Source is registry when the report was filled from the registry, manual
	// when its periods were typed by hand.
	Source string `json:"source" example:"manual"`
}

// RegistryDayDTO is one local day of a site's record.
type RegistryDayDTO struct {
	Date string `json:"date" example:"2026-11-26"`
	// Basis is live (today), approved (a closed day, or an earlier day typed by
	// hand with an approved report), closing (a registry day the system has not
	// closed yet) or awaiting_approval (a day before the site joined the registry
	// that has no approved report: no figures). The figures are the same for
	// every role.
	Basis string `json:"basis" example:"live"`
	// Live is true for today, which is still going. Partial is true for a day
	// whose figures cover only part of it (today, up to the current minute).
	Live     bool                 `json:"live"`
	Partial  bool                 `json:"partial"`
	Segments []RegistrySegmentDTO `json:"segments"`
	Hours    []RegistryHourDTO    `json:"hours"`
	Totals   *RegistryFiguresDTO  `json:"totals"`
	Report   *RegistryReportDTO   `json:"report"`
	// Closed is true once the system has closed the day: an approved report made
	// from the registry exists (DECISIONS 083). Nobody closes a day by hand.
	Closed bool `json:"closed"`
	// Revision is that report's revision. RevisedAt is present only after a late
	// change gave the closed day a new revision; the earlier ones are kept.
	Revision  int        `json:"revision,omitempty"`
	RevisedAt *time.Time `json:"revised_at,omitempty"`
	// CarriedOverFrom is the day the site went down, present only when the day
	// began with the site already down. ContinuesNextDay is true for a closed day
	// that ended with the site still down.
	CarriedOverFrom  string `json:"carried_over_from,omitempty" example:"2026-11-25"`
	ContinuesNextDay bool   `json:"continues_next_day"`
	// VerifiedMinutes is the time of the day someone vouched for (a check-in, or a
	// reported outage); UnverifiedMinutes the rest, which still reads UP
	// (DECISIONS 106). Coloplus staff only, for days on the registry.
	VerifiedMinutes   *int `json:"verified_minutes,omitempty"`
	UnverifiedMinutes *int `json:"unverified_minutes,omitempty"`
}

// SiteRegistryResponse is a site's days, newest first, and for Coloplus the
// list of changes.
type SiteRegistryResponse struct {
	Days   []RegistryDayDTO   `json:"days"`
	Events []RegistryEventDTO `json:"events,omitempty"`
}

// RegistryOutageDTO is an outage incident that a DOWN entry opened.
type RegistryOutageDTO struct {
	IncidentID string `json:"incident_id"`
	// Incident (with its title) is for Coloplus staff; everyone gets the reference.
	Incident    *IncidentRefDTO `json:"incident"`
	IncidentRef string          `json:"incident_ref,omitempty" names:"IncidentID:incident_ref"`
	SiteID      string          `json:"site_id"`
	SiteName    string          `json:"site_name,omitempty" names:"SiteID:site"`
	// Category names the fault, so only Coloplus staff get it.
	Category string `json:"category,omitempty"`
	// Severity, the full workflow status and the owner are Coloplus-only; the
	// customer gets status open or restored.
	Severity        string             `json:"severity,omitempty"`
	Status          string             `json:"status" example:"open"`
	StartedAt       time.Time          `json:"started_at"`
	RestoredAt      *time.Time         `json:"restored_at"`
	DurationMinutes int                `json:"duration_minutes"`
	Reason          *RegistryReasonDTO `json:"reason"`
	OwnerID         string             `json:"owner_id,omitempty"`
	OwnerName       string             `json:"owner_name,omitempty" names:"OwnerID:user"`
}

type RegistryOutagesResponse struct {
	Outages []RegistryOutageDTO `json:"outages"`
	Total   int                 `json:"total"`
	Limit   int                 `json:"limit"`
	Offset  int                 `json:"offset"`
}

// SiteOperationsDTO is a site's operating values. The fuel rate and tank belong
// to the site record; the rest are set here by supervisors and administrators.
type SiteOperationsDTO struct {
	ConsumptionLPH      *float64 `json:"consumption_lph"`
	TankCapacityLitres  *float64 `json:"tank_capacity_litres"`
	FuelThresholdLitres *float64 `json:"fuel_threshold_litres"`
	// RegistryStartedOn is the first day (2026-11-26) the site's reports come
	// from the registry. Before it, periods are typed by hand.
	RegistryStartedOn *string `json:"registry_started_on"`
}

// FuelSettingsDTO is a site's fuel settings: the agreed litres per running
// hour, the tank size and the low-diesel threshold. A PUT replaces all three; a
// null clears one (DECISIONS 100).
type FuelSettingsDTO struct {
	ConsumptionLPH      *float64 `json:"consumption_lph"`
	TankCapacityLitres  *float64 `json:"tank_capacity_litres"`
	FuelThresholdLitres *float64 `json:"fuel_threshold_litres"`
}

// AlertPersonDTO names one person an alert goes to.
type AlertPersonDTO struct {
	ID   string `json:"id"`
	Name string `json:"name" names:"ID:user"`
	// Role is the person's role id, so a list can say who is staff and who is the customer.
	Role string `json:"role"`
	// RoleName is that role's name as it stands now.
	RoleName string `json:"role_name"`
}

// AlertRuleDTO says who is told about one kind of alert at a site.
type AlertRuleDTO struct {
	Kind string `json:"kind" example:"site_down"`
	// Mode is supervisors, supervisors_and_reporters, selected or roles.
	Mode    string   `json:"mode" example:"supervisors"`
	UserIDs []string `json:"user_ids"`
	// RoleIDs are the roles told when mode is roles: everyone holding one who
	// can see the site.
	RoleIDs  []string         `json:"role_ids"`
	Resolved []AlertPersonDTO `json:"resolved"`
	// Candidates are the people who can see this site and can be picked by name.
	Candidates []AlertPersonDTO `json:"candidates"`
	// RoleChoices are the roles that can be chosen for mode roles.
	RoleChoices []AlertRoleDTO `json:"role_choices"`
	// IsDefault is true when nobody has configured this site and kind yet.
	IsDefault bool `json:"is_default"`
}

// AlertRoleDTO is a role that can be chosen for an alert.
type AlertRoleDTO struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// AlertRuleRequest sets who is told. user_ids is used with mode selected and
// role_ids with mode roles.
type AlertRuleRequest struct {
	Mode    string   `json:"mode"`
	UserIDs []string `json:"user_ids"`
	RoleIDs []string `json:"role_ids"`
}

// ApprovalItemDTO is one second-person decision waiting for the person. It is
// decided through the endpoint of its own kind: daily_report and
// report_correction through /daily-reports/:id/approve|reject, registry_entry
// through /registry/events/:id/approve|reject, restoration through
// /incidents/:id/transition (verified), maintenance through
// /maintenance/:id/approve|reject.
type ApprovalItemDTO struct {
	Kind     string `json:"kind" example:"registry_entry"`
	ID       string `json:"id"`
	SiteID   string `json:"site_id"`
	SiteName string `json:"site_name,omitempty" names:"SiteID:site"`
	Title    string `json:"title"`
	Detail   string `json:"detail,omitempty"`
	// By is who made or asked for it, and may not decide it themselves.
	By     string    `json:"by,omitempty"`
	ByName string    `json:"by_name,omitempty" names:"By:user"`
	At     time.Time `json:"at"`
	// CanDecide is false for something the person made themselves.
	CanDecide bool `json:"can_decide"`
}

type ApprovalsResponse struct {
	Items []ApprovalItemDTO `json:"items"`
	Total int               `json:"total"`
}

// DowntimeReasonRequest adds a reason to the list. The code is made from the
// component and label.
type DowntimeReasonRequest struct {
	Component        string `json:"component" example:"generator"`
	Subgroup         string `json:"subgroup,omitempty" example:"Mechanical"`
	Label            string `json:"label" example:"Exhaust fault"`
	NeedsNote        bool   `json:"needs_note"`
	IncidentCategory string `json:"incident_category" example:"generator_failure"`
}

// DowntimeReasonPatch changes a reason's label, note rule or whether it is
// offered. Retiring a reason keeps every entry that used it.
type DowntimeReasonPatch struct {
	Label     string `json:"label"`
	NeedsNote bool   `json:"needs_note"`
	Active    bool   `json:"active"`
}

// RegistryRangeDayDTO is one finished day across the sites on the registry that
// day. A day with no such site has sites 0 and no availability: a gap, not a zero.
type RegistryRangeDayDTO struct {
	Date  string `json:"date" example:"2026-11-20"`
	Sites int    `json:"sites"`
	// DowntimeMinutes and Outages add the sites' day figures up; an outage is
	// counted on every day it touches.
	DowntimeMinutes int `json:"downtime_minutes"`
	Outages         int `json:"outages"`
	// RestoredOutages were restored inside the day; OpenOutages were still down at
	// its end (for today, still down now). They add up to outages.
	RestoredOutages int `json:"restored_outages"`
	OpenOutages     int `json:"open_outages"`
	// Live is true for today, which is still going; Partial for a day whose
	// figures cover only part of it (today, up to the current minute).
	Live    bool `json:"live"`
	Partial bool `json:"partial"`
	// AvailabilityPercent is the share of the counted site-minutes the sites were
	// not down; null when nothing is counted.
	AvailabilityPercent *float64 `json:"availability_percent"`
	// AssumedMinutes is up time nobody entered: assumed, never confirmed.
	AssumedMinutes int `json:"assumed_minutes"`
	// ClosedSites have a final report made from the registry; ClosingSites are
	// the other counted sites. For a customer a closing site adds no figures.
	ClosedSites      int `json:"closed_sites"`
	ClosingSites     int `json:"closing_sites"`
	CarriedOverSites int `json:"carried_over_sites"`
	// GeneratorHours is sent to whoever holds registry.detail.
	GeneratorHours *float64 `json:"generator_hours,omitempty"`
}

// RegistryRangeHourDTO is one hour across the sites on the registry, sent for a
// range of at most 31 days so a short range can be drawn hour by hour and as an
// hour-by-day grid. The
// current hour covers only the minutes gone by (partial).
type RegistryRangeHourDTO struct {
	At                  time.Time `json:"at"`
	Sites               int       `json:"sites"`
	DowntimeMinutes     int       `json:"downtime_minutes"`
	AvailabilityPercent *float64  `json:"availability_percent"`
	Partial             bool      `json:"partial"`
}

// RegistryRangeTotalsDTO covers the whole range.
type RegistryRangeTotalsDTO struct {
	AvailabilityPercent *float64 `json:"availability_percent"`
	DowntimeMinutes     int      `json:"downtime_minutes"`
	// Outages counts each outage that touches the range once. RestoredOutages
	// were restored inside the range, OpenOutages were not (still down at its end,
	// or restored after it); they add up to outages. MttrMinutes is the mean whole
	// duration (DOWN entry to UP entry) of the restored ones, null when none was;
	// an open outage is left out of it. With one restored outage, MTTR equals
	// that outage's own time down.
	Outages         int      `json:"outages"`
	RestoredOutages int      `json:"restored_outages"`
	OpenOutages     int      `json:"open_outages"`
	MttrMinutes     *float64 `json:"mttr_minutes"`
	AssumedMinutes  int      `json:"assumed_minutes"`
	// Sites on the registry at some point in the range, Days in it and SiteDays
	// the site-days counted.
	Sites    int `json:"sites"`
	Days     int `json:"days"`
	SiteDays int `json:"site_days"`
}

// RegistryRangeSiteDTO is one site's share of the range.
type RegistryRangeSiteDTO struct {
	SiteID              string   `json:"site_id"`
	SiteName            string   `json:"site_name"`
	Region              string   `json:"region,omitempty"`
	AvailabilityPercent *float64 `json:"availability_percent"`
	DowntimeMinutes     int      `json:"downtime_minutes"`
	Outages             int      `json:"outages"`
	SiteDays            int      `json:"site_days"`
}

// RegistryRangeSummaryResponse is the registry summary for a range of days, today included.
type RegistryRangeSummaryResponse struct {
	From string `json:"from" example:"2026-11-01"`
	To   string `json:"to" example:"2026-11-29"`
	// SitesInScope are the active sites the person can see in the filter; only
	// those on the registry are counted.
	SitesInScope int                   `json:"sites_in_scope"`
	Days         []RegistryRangeDayDTO `json:"days"`
	// Hours is the same figures hour by hour for a range of up to 31 days, empty
	// for a longer one.
	Hours  []RegistryRangeHourDTO `json:"hours"`
	Totals RegistryRangeTotalsDTO `json:"totals"`
	// TopSites are the sites with the most downtime, most first.
	TopSites []RegistryRangeSiteDTO `json:"top_sites"`
	// TopSitesCapped is set when more sites were counted than listed.
	TopSitesCapped bool `json:"top_sites_capped"`
}
