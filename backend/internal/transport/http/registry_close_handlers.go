package httpapi

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

// closeRegistryDays godoc
//
//	@Summary		Close finished registry days now
//	@Description	Runs the nightly close at once: every active site on the registry gets a final report for each finished day (the last seven) that has none, and any leftover registry draft is finished. Safe to repeat; a day that already has a report is left alone. For administrators, for example after a site's registry start date is moved earlier.
//	@Tags			registry
//	@Produce		json
//	@Success		200	{object}	map[string]int
//	@Router			/api/v1/registry/close-days [post]
func (a *api) closeRegistryDays(c *gin.Context) {
	sum, err := a.reports.CloseRegistryDaysNow(c.Request.Context(), actorFrom(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"created": sum.Created, "finalised": sum.Finalised, "revised": sum.Revised,
		"unchanged": sum.Unchanged, "skipped": sum.Skipped,
	})
}
