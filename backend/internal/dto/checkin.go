package dto

import "time"

// CheckinOutageRequest is downtime that fell inside the span being checked in:
// the same fields as a past outage (DECISIONS 093).
type CheckinOutageRequest struct {
	From       time.Time `json:"from"`
	To         time.Time `json:"to"`
	ReasonCode string    `json:"reason_code" example:"grid_outage"`
	Note       string    `json:"note,omitempty"`
}

// CheckinRequest says the site was up until a time, with any downtime inside the span.
type CheckinRequest struct {
	// To is the time the site was last seen up (RFC 3339); now when left out. It
	// cannot be in the future nor earlier than where the site was last tracked to.
	To *time.Time `json:"to,omitempty"`
	// Note is Coloplus's own and is never shown to a customer.
	Note string `json:"note,omitempty"`
	// Outages are the downtime inside the span: each has to fall inside it.
	Outages []CheckinOutageRequest `json:"outages,omitempty"`
	// ClientKey makes a retry safe: the same key returns the same check-in.
	ClientKey string `json:"client_key,omitempty"`
}

// CheckinDTO is one check-in: the span someone vouched for.
type CheckinDTO struct {
	ID         string    `json:"id"`
	SiteID     string    `json:"site_id"`
	CoversFrom time.Time `json:"covers_from"`
	CoversTo   time.Time `json:"covers_to"`
	EnteredAt  time.Time `json:"entered_at"`
	EnteredBy  string    `json:"entered_by"`
	// EnteredByName is filled in by the server.
	EnteredByName string `json:"entered_by_name,omitempty" names:"EnteredBy:user"`
	Note          string `json:"note,omitempty"`
	// Live is true when it was entered when it says (within 15 minutes of its end),
	// false when it was entered after the fact.
	Live bool `json:"live"`
	// Clamped is true when the span was cut to the longest one a check-in may attest
	// (48 hours): the earlier time stays unverified.
	Clamped bool `json:"clamped"`
	// State is active or voided.
	State        string     `json:"state" example:"active"`
	VoidedBy     string     `json:"voided_by,omitempty"`
	VoidedByName string     `json:"voided_by_name,omitempty" names:"VoidedBy:user"`
	VoidedAt     *time.Time `json:"voided_at,omitempty"`
	VoidReason   string     `json:"void_reason,omitempty"`
}

// CheckinResponse is what a check-in wrote.
type CheckinResponse struct {
	Checkin CheckinDTO `json:"checkin"`
	// Outages are the past outages entered with it, in the order sent.
	Outages  []PastOutageResponse `json:"outages"`
	Repeated bool                 `json:"repeated,omitempty"`
}

// SiteCheckinsResponse is a site's check-ins and where it is tracked to.
type SiteCheckinsResponse struct {
	Checkins []CheckinDTO `json:"checkins"`
	// TrackedUntil is where the last check-in ended, null when there is none; DueAt
	// is when the next update is due under the longest acceptable gap.
	TrackedUntil *time.Time `json:"tracked_until"`
	DueAt        *time.Time `json:"due_at"`
	GapMinutes   int        `json:"gap_minutes" example:"240"`
}

// ComplianceFiguresDTO is how well a stretch of a site was tracked. Percentages are
// null when nothing applies; stretches are added from minutes and counts, never
// from percentages.
type ComplianceFiguresDTO struct {
	EligibleMinutes   int `json:"eligible_minutes"`
	VerifiedMinutes   int `json:"verified_minutes"`
	UnverifiedMinutes int `json:"unverified_minutes"`
	// ExpectedUpdates counts the finished slots of the longest acceptable gap;
	// Actual were updated as they happened, Late the same day after the fact,
	// Missed on a later day or never. Missing is Late plus Missed. DownSlots
	// counts the finished slots the site was down for throughout: they are not
	// expected, since a down site cannot be checked in.
	ExpectedUpdates   int      `json:"expected_updates"`
	DownSlots         int      `json:"down_slots"`
	ActualUpdates     int      `json:"actual_updates"`
	LateUpdates       int      `json:"late_updates"`
	MissedUpdates     int      `json:"missed_updates"`
	MissingUpdates    int      `json:"missing_updates"`
	CompliancePercent *float64 `json:"compliance_percent"`
	VerifiedPercent   *float64 `json:"verified_percent"`
}

// ComplianceDayDTO is one day of one site.
type ComplianceDayDTO struct {
	Date    string               `json:"date" example:"2026-12-22"`
	Figures ComplianceFiguresDTO `json:"figures"`
}

// SiteComplianceDTO is one site's figures over the range.
type SiteComplianceDTO struct {
	SiteID       string               `json:"site_id"`
	SiteName     string               `json:"site_name"`
	TenantID     string               `json:"tenant_id"`
	State        string               `json:"state"`
	TrackedUntil *time.Time           `json:"tracked_until"`
	Totals       ComplianceFiguresDTO `json:"totals"`
	// Days is filled for a range of up to 31 days.
	Days []ComplianceDayDTO `json:"days"`
}

// ComplianceResponse is how well the sites in scope were tracked.
type ComplianceResponse struct {
	From       string               `json:"from" example:"2026-12-16"`
	To         string               `json:"to" example:"2026-12-22"`
	GapMinutes int                  `json:"gap_minutes" example:"240"`
	Totals     ComplianceFiguresDTO `json:"totals"`
	Sites      []SiteComplianceDTO  `json:"sites"`
}
