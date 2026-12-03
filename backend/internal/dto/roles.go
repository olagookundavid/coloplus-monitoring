package dto

// RoleDTO is a role as the administrator edits it.
type RoleDTO struct {
	ID          string `json:"id" example:"supervisor"`
	Name        string `json:"name" example:"Operations supervisor"`
	MFARequired bool   `json:"mfa_required"`
	// UserCount is the active people holding the role.
	UserCount   int      `json:"user_count"`
	Permissions []string `json:"permissions"`
	// Builtin roles were there from the start: they can be renamed and edited
	// but not deleted.
	Builtin bool `json:"builtin"`
	// Deletable is false when the role cannot be deleted; why_not says why.
	Deletable bool   `json:"deletable"`
	WhyNot    string `json:"why_not,omitempty"`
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

// CreateRoleRequest adds a role.
type CreateRoleRequest struct {
	// Name is what people see, 2 to 60 characters, not used by another role.
	Name string `json:"name" example:"Regional manager"`
	// CopyFrom is the id of a role to start from; its permissions are copied
	// (locked ones never are). Leave it out to start with none.
	CopyFrom string `json:"copy_from,omitempty" example:"supervisor"`
}

// RenameRoleRequest changes a role's name; its id stays.
type RenameRoleRequest struct {
	Name string `json:"name"`
}

// RoleMFARequest sets whether a role must use two-step sign-in.
type RoleMFARequest struct {
	Required bool `json:"required"`
}
