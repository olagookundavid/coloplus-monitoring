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
	return dto.RoleDTO{ID: r.ID, Name: r.Name, MFARequired: r.MFARequired, UserCount: r.UserCount, Permissions: perms}
}

// listRoles godoc
//
//	@Summary		Roles and the permission catalogue
//	@Description	Every role with how many people hold it, whether it needs two-step sign-in and the permissions it holds, and the catalogue of permissions grouped by area. Only for people who may manage roles (administrators). Locked permissions cannot be moved between roles; required_for names the roles that always keep one.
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
