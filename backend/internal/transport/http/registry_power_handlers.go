package httpapi

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"coloplus-backend/internal/dto"
	"coloplus-backend/internal/services"
)

func powerChoiceDTO(c services.PowerChoice) *dto.PowerChoiceDTO {
	if c.Code == "" {
		return nil
	}
	return &dto.PowerChoiceDTO{Code: c.Code, Label: c.Label}
}

func powerChoiceDTOs(list []services.PowerChoice) []dto.PowerChoiceDTO {
	out := make([]dto.PowerChoiceDTO, len(list))
	for i, c := range list {
		out[i] = dto.PowerChoiceDTO{Code: c.Code, Label: c.Label}
	}
	return out
}

// setPowerMode godoc
//
//	@Summary		Change what is running a site
//	@Description	One request in place of a generator entry and a grid entry (DECISIONS 089). mode is one of the site's own power sources (grid, generator or battery by default; see power_sources on the board row): grid is grid on with the generator stopped, generator is the generator running with the grid off, battery is both off. The entries that differ from the record at occurred_at are written, both at the same time and in one transaction, through the same rules as POST /sites/{id}/registry/events: the backdating window (a late change waits as pending_approval for a supervisor, one approval for each entry), conflicts with later entries, closed days revised, the generator's fuel. A mode the site is already on answers 409; a mode the site does not have answers 400. Send a client_key so a retry returns the same entries (200 instead of 201). The site's status (UP or DOWN) is not touched.
//	@Tags			registry
//	@Accept			json
//	@Produce		json
//	@Param			id		path		string						true	"Site id"
//	@Param			body	body		dto.PowerModeRequest		true	"The mode"
//	@Success		201		{object}	dto.PowerModeResponse
//	@Failure		400		{object}	dto.ErrorResponse
//	@Failure		409		{object}	dto.ErrorResponse
//	@Router			/api/v1/sites/{id}/registry/power-mode [post]
func (a *api) setPowerMode(c *gin.Context) {
	var req dto.PowerModeRequest
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	actor := actorFrom(c)
	res, err := a.registry.SetPowerMode(c.Request.Context(), actor, c.Param("id"), services.PowerModeInput{
		Mode: req.Mode, OccurredAt: req.OccurredAt, Note: req.Note, ClientKey: req.ClientKey,
	})
	if err != nil {
		a.fail(c, err)
		return
	}
	reasons := a.reasonsFor(c, actor)
	out := dto.PowerModeResponse{
		Entries: make([]dto.RegistryEventDTO, len(res.Entries)), Pending: res.Pending, Repeated: res.Repeated,
		Mode: powerChoiceDTO(res.Mode),
	}
	for i, e := range res.Entries {
		out.Entries[i] = a.registryEventDTO(e, reasons)
	}
	status := http.StatusCreated
	if res.Repeated {
		status = http.StatusOK
	}
	a.respondNamed(c, status, out)
}

// recordPastOutage godoc
//
//	@Summary		Add an outage that is already over
//	@Description	One DOWN (from, with the cause) and one UP (to), written together and checked as a pair (DECISIONS 093), so a forgotten outage can be added even when a later outage is already on record. The site has to be UP at from and no status entry may fall between from and to (409 otherwise, naming the entry). to cannot be in the future. When from is older than the backdating window, both entries wait as pending_approval for a supervisor, who approves or rejects them as one decision (approving or rejecting either id decides both). Its incident is opened and restored at once; no site-down or site-back-up alert is sent for an outage that is already over. Voiding either half voids both. Send a client_key so a retry returns the same entries (200 instead of 201).
//	@Tags			registry
//	@Accept			json
//	@Produce		json
//	@Param			id		path		string						true	"Site id"
//	@Param			body	body		dto.PastOutageRequest		true	"The outage"
//	@Success		201		{object}	dto.PastOutageResponse
//	@Failure		400		{object}	dto.ErrorResponse
//	@Failure		409		{object}	dto.ErrorResponse
//	@Router			/api/v1/sites/{id}/registry/past-outage [post]
func (a *api) recordPastOutage(c *gin.Context) {
	var req dto.PastOutageRequest
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	actor := actorFrom(c)
	res, err := a.registry.RecordPastOutage(c.Request.Context(), actor, c.Param("id"), services.PastOutageInput{
		From: req.From, To: req.To, ReasonCode: req.ReasonCode, Note: req.Note, ClientKey: req.ClientKey,
	})
	if err != nil {
		a.fail(c, err)
		return
	}
	reasons := a.reasonsFor(c, actor)
	out := dto.PastOutageResponse{
		Down: a.registryEventDTO(res.Down, reasons), Up: a.registryEventDTO(res.Up, reasons),
		Incident: registryIncidentRef(res.IncidentID), Pending: res.Pending, Repeated: res.Repeated,
	}
	status := http.StatusCreated
	if res.Repeated {
		status = http.StatusOK
	}
	a.respondNamed(c, status, out)
}
