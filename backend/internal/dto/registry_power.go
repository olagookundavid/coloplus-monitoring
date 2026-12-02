package dto

import "time"

// PowerChoiceDTO is one power source: the code the API takes and its label.
type PowerChoiceDTO struct {
	Code  string `json:"code" example:"generator"`
	Label string `json:"label" example:"Generator"`
}

// PowerModeRequest changes what is running a site (DECISIONS 089).
type PowerModeRequest struct {
	// Mode is one of the site's power sources (see power_sources on the board
	// row, or power_mode_choices on the site's operating values).
	Mode string `json:"mode" example:"generator"`
	// OccurredAt defaults to now; further back than the backdating window the
	// change waits for a supervisor.
	OccurredAt *time.Time `json:"occurred_at,omitempty"`
	Note       string     `json:"note,omitempty"`
	// ClientKey makes a retry return the same entries (200 instead of 201).
	ClientKey string `json:"client_key,omitempty"`
}

// PowerModeResponse is what the change did.
type PowerModeResponse struct {
	// Entries are the generator and grid entries written, in the order written;
	// a track already at the wanted value is not written.
	Entries []RegistryEventDTO `json:"entries"`
	// Pending is true when the change is late and waits for a supervisor; the
	// site's mode has not changed until it is approved.
	Pending  bool `json:"pending"`
	Repeated bool `json:"repeated"`
	// Mode is what is running the site now; null when the registry cannot tell.
	Mode *PowerChoiceDTO `json:"mode"`
}
