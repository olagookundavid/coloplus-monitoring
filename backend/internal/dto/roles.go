package dto

// RoleDTO is a role as the administrator edits it.
type RoleDTO struct {
	ID          string `json:"id" example:"supervisor"`
	Name        string `json:"name" example:"Operations supervisor"`
	MFARequired bool   `json:"mfa_required"`
	// UserCount is the active people holding the role.
	UserCount   int      `json:"user_count"`
	Permissions []string `json:"permissions"`
}

// PermissionDTO is one permission in the catalogue.
type PermissionDTO struct {
	ID          string `json:"id" example:"sites.manage"`
	Description string `json:"description"`
	// Group is the area it belongs to, for laying the list out.
	Group string `json:"group" example:"Sites"`
	// Locked permissions cannot be added to or removed from any role.
	Locked bool `json:"locked"`
	// RequiredFor lists the roles that always keep it.
	RequiredFor []string `json:"required_for,omitempty"`
}

// RolesResponse is every role and the catalogue of permissions.
type RolesResponse struct {
	Roles       []RoleDTO       `json:"roles"`
	Permissions []PermissionDTO `json:"permissions"`
}

// RolePermissionsRequest replaces the permissions a role holds.
type RolePermissionsRequest struct {
	Permissions []string `json:"permissions"`
}

// RoleMFARequest sets whether a role must use two-step sign-in.
type RoleMFARequest struct {
	Required bool `json:"required"`
}
