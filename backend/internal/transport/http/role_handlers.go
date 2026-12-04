package httpapi

import (
	"net/http"

	"coloplus-backend/internal/domain"
	"coloplus-backend/internal/dto"

	"github.com/gin-gonic/gin"
)

func roleDTO(r domain.RoleInfo) dto.RoleDTO {
	perms := r.Permissions
	if perms == nil {
		perms = []string{}
	}
	return dto.RoleDTO{
		ID: r.ID, Name: r.Name, MFARequired: r.MFARequired, UserCount: r.UserCount, Permissions: perms,
		Builtin: r.Builtin, Deletable: r.WhyNotDeletable == "", WhyNot: r.WhyNotDeletable,
	}
}

// createRole godoc
//
//	@Summary		Add a role
//	@Description	Adds a role the administrator can then give permissions and people. The id is made from the name; the name must be 2 to 60 characters and not used by another role (409). copy_from starts it with another role's permissions (the locked ones are never copied); without it the role holds nothing. It does not need two-step sign-in until the administrator says so. Recorded in the audit log.
//	@Tags			roles
//	@Accept			json
//	@Produce		json
//	@Param			body	body		dto.CreateRoleRequest	true	"The new role"
//	@Success		201		{object}	dto.RoleDTO
//	@Failure		400		{object}	dto.ErrorResponse
//	@Failure		409		{object}	dto.ErrorResponse
//	@Router			/api/v1/roles [post]
func (a *api) createRole(c *gin.Context) {
	var req dto.CreateRoleRequest
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	role, err := a.roles.Create(c.Request.Context(), actorFrom(c), req.Name, req.CopyFrom)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, roleDTO(role))
}

// renameRole godoc
//
//	@Summary		Rename a role
//	@Description	Changes the name people see; the id stays, so nothing that refers to the role is affected. Same name rules as creating one (409 when another role has it). Recorded in the audit log.
//	@Tags			roles
//	@Accept			json
//	@Produce		json
//	@Param			id		path		string					true	"Role id"
//	@Param			body	body		dto.RenameRoleRequest	true	"The new name"
//	@Success		200		{object}	dto.RoleDTO
//	@Failure		400		{object}	dto.ErrorResponse
//	@Failure		404		{object}	dto.ErrorResponse
//	@Failure		409		{object}	dto.ErrorResponse
//	@Router			/api/v1/roles/{id} [patch]
func (a *api) renameRole(c *gin.Context) {
	var req dto.RenameRoleRequest
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	role, err := a.roles.Rename(c.Request.Context(), actorFrom(c), c.Param("id"), req.Name)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, roleDTO(role))
}

// deleteRole godoc
//
//	@Summary		Delete a role
//	@Description	Removes a role nobody holds. The roles the system started with (builtin), a role any person holds (disabled accounts included) and a role a site's alert rule names answer 409 with the reason, which GET /roles also gives as why_not. Recorded in the audit log.
//	@Tags			roles
//	@Param			id	path	string	true	"Role id"
//	@Success		204
//	@Failure		404	{object}	dto.ErrorResponse
//	@Failure		409	{object}	dto.ErrorResponse
//	@Router			/api/v1/roles/{id} [delete]
func (a *api) deleteRole(c *gin.Context) {
	if err := a.roles.Delete(c.Request.Context(), actorFrom(c), c.Param("id")); err != nil {
		a.fail(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

// listRoles godoc
//
//	@Summary		Roles and the permission catalogue
//	@Description	Every role with how many people hold it, whether it needs two-step sign-in and the permissions it holds, and the catalogue of permissions grouped by area. Administrators (roles.manage) get everything. A person who manages people but not roles (the NOC Manager) gets only the roles they may hand out, without administrator roles and without the permission catalogue. Locked permissions cannot be moved between roles; required_for names the roles that always keep one.
//	@Tags			roles
//	@Produce		json
//	@Success		200	{object}	dto.RolesResponse
//	@Router			/api/v1/roles [get]
func (a *api) listRoles(c *gin.Context) {
	list, err := a.roles.List(c.Request.Context(), actorFrom(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	out := dto.RolesResponse{Roles: make([]dto.RoleDTO, len(list.Roles)), Permissions: make([]dto.PermissionDTO, len(list.Permissions))}
	for i, r := range list.Roles {
		out.Roles[i] = roleDTO(r)
	}
	for i, p := range list.Permissions {
		out.Permissions[i] = dto.PermissionDTO{ID: p.ID, Description: p.Description, Group: p.Group, Locked: p.Locked, RequiredFor: p.RequiredFor}
	}
	c.JSON(http.StatusOK, out)
}

// setRolePermissions godoc
//
//	@Summary		Set what a role may do
//	@Description	Replaces the permissions the role holds, effective on the next request of everyone in it. The administrator role always keeps users.manage, roles.manage and sites.all; published.read and roles.manage cannot be added to or removed from any role; an unknown permission answers 400. Approvals still need a second person whatever a role holds. Recorded in the audit log with what was added and removed.
//	@Tags			roles
//	@Accept			json
//	@Produce		json
//	@Param			id		path		string						true	"Role id"
//	@Param			body	body		dto.RolePermissionsRequest	true	"The full set"
//	@Success		200		{object}	dto.RoleDTO
//	@Failure		400		{object}	dto.ErrorResponse
//	@Failure		404		{object}	dto.ErrorResponse
//	@Router			/api/v1/roles/{id}/permissions [put]
func (a *api) setRolePermissions(c *gin.Context) {
	var req dto.RolePermissionsRequest
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	role, err := a.roles.SetPermissions(c.Request.Context(), actorFrom(c), c.Param("id"), req.Permissions)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, roleDTO(role))
}

// setRoleMFA godoc
//
//	@Summary		Require or relax two-step sign-in for a role
//	@Description	The administrator role always needs it. People already in the role who have not set it up hold no permissions until they do.
//	@Tags			roles
//	@Accept			json
//	@Produce		json
//	@Param			id		path		string				true	"Role id"
//	@Param			body	body		dto.RoleMFARequest	true	"Whether it is required"
//	@Success		200		{object}	dto.RoleDTO
//	@Router			/api/v1/roles/{id}/mfa [put]
func (a *api) setRoleMFA(c *gin.Context) {
	var req dto.RoleMFARequest
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	role, err := a.roles.SetMFARequired(c.Request.Context(), actorFrom(c), c.Param("id"), req.Required)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, roleDTO(role))
}
