package dto

// RegistryConfirmRequest completes a pending confirmation: the real cause, as
// for a DOWN entry. The time is not sent; it is the moment the pending entry was
// made.
type RegistryConfirmRequest struct {
	// ReasonCode is required, from GET /downtime-reasons.
	ReasonCode string `json:"reason_code" example:"rect_tripped"`
	// Note is required when the reason asks for a description.
	Note string `json:"note,omitempty"`
	// GeneratorRunning records whether the generator is still running.
	GeneratorRunning *bool `json:"generator_running,omitempty"`
	// ClientKey makes a retry safe: the same key returns the same entry.
	ClientKey string `json:"client_key,omitempty"`
}
