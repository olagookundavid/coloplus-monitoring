package httpapi

import (
	"net/http"

	"coloplus-backend/internal/dto"
	"coloplus-backend/internal/services"

	"github.com/gin-gonic/gin"
)

// confirmRegistryEvent godoc
//
//	@Summary		Confirm a pending confirmation as DOWN
//	@Description	Completes a status entry of pending_confirmation with the real cause. In one step it adds a DOWN entry at the moment the pending entry was made (so the time down runs from when it was first marked), opens the site's incident, tells the people chosen for the site (the alert says how long it waited) and revises any closed day it reaches. The pending entry stays on the record. The pending entry has to be the site's current status and to count (not itself waiting for a supervisor's approval); otherwise 409. The cause is required (and a description when the reason asks for one). To clear a false alarm instead, record an UP entry. Send a client_key so a retry returns the same entry (200 instead of 201).
//	@Tags			registry
//	@Accept			json
//	@Produce		json
//	@Param			id		path		string						true	"Id of the pending_confirmation entry"
//	@Param			body	body		dto.RegistryConfirmRequest	true	"The cause"
//	@Success		201		{object}	dto.RegistryRecordResponse
//	@Failure		400		{object}	dto.ErrorResponse
//	@Failure		409		{object}	dto.ErrorResponse
//	@Router			/api/v1/registry/events/{id}/confirm [post]
func (a *api) confirmRegistryEvent(c *gin.Context) {
	var req dto.RegistryConfirmRequest
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	actor := actorFrom(c)
	res, err := a.registry.Confirm(c.Request.Context(), actor, c.Param("id"), services.ConfirmInput{
		ReasonCode: req.ReasonCode, Note: req.Note, GeneratorRunning: req.GeneratorRunning, ClientKey: req.ClientKey,
	})
	if err != nil {
		a.fail(c, err)
		return
	}
	status := http.StatusCreated
	if res.Repeated {
		status = http.StatusOK
	}
	a.respondNamed(c, status, a.recordResponse(c, actor, res))
}
