package httpapi

import (
	"net/http"
	"time"

	"coloplus-backend/internal/dto"
	"coloplus-backend/internal/services"

	"github.com/gin-gonic/gin"
)

// CookieConfig describes the browser cookie that carries the access token.
type CookieConfig struct {
	Name     string
	Domain   string
	Secure   bool
	SameSite http.SameSite
}

func (a *api) setAuthCookie(c *gin.Context, token string, expires time.Time) {
	http.SetCookie(c.Writer, &http.Cookie{
		Name: a.cookie.Name, Value: token, Path: "/", Domain: a.cookie.Domain,
		Expires: expires, HttpOnly: true, Secure: a.cookie.Secure, SameSite: a.cookie.SameSite,
	})
}

// deviceCookieName is the remembered-device cookie, named after the access cookie.
func (a *api) deviceCookieName() string { return a.cookie.Name + "_device" }

// devicePath keeps the remembered-device cookie to the sign-in routes, so it
// travels with no other request.
const devicePath = "/api/v1/auth"

func (a *api) setDeviceCookie(c *gin.Context, secret string, expires time.Time) {
	http.SetCookie(c.Writer, &http.Cookie{
		Name: a.deviceCookieName(), Value: secret, Path: devicePath, Domain: a.cookie.Domain,
		Expires: expires, HttpOnly: true, Secure: a.cookie.Secure, SameSite: a.cookie.SameSite,
	})
}

func (a *api) clearDeviceCookie(c *gin.Context) {
	http.SetCookie(c.Writer, &http.Cookie{
		Name: a.deviceCookieName(), Value: "", Path: devicePath, Domain: a.cookie.Domain,
		MaxAge: -1, HttpOnly: true, Secure: a.cookie.Secure, SameSite: a.cookie.SameSite,
	})
}

func (a *api) clearAuthCookie(c *gin.Context) {
	http.SetCookie(c.Writer, &http.Cookie{
		Name: a.cookie.Name, Value: "", Path: "/", Domain: a.cookie.Domain,
		MaxAge: -1, HttpOnly: true, Secure: a.cookie.Secure, SameSite: a.cookie.SameSite,
	})
}

// login godoc
//
//	@Summary		Sign in
//	@Description	Checks the password and, when two-step verification is on, the authenticator code. On success the access token is set as an HttpOnly cookie and also returned. When a code is needed the response status is "mfa_required" and no token is issued: send the request again with totp_code. Send remember_device with a correct code to remember this browser: it then skips the code, not the password, until device_expires_at (a second HttpOnly cookie, kept to /api/v1/auth). A password change or reset, or a two-step reset, ends every remembered browser.
//	@Tags			auth
//	@Accept			json
//	@Produce		json
//	@Param			body	body		dto.LoginRequest	true	"Credentials"
//	@Success		200		{object}	dto.LoginResponse
//	@Failure		401		{object}	dto.ErrorResponse
//	@Failure		429		{object}	dto.ErrorResponse
//	@Router			/api/v1/auth/login [post]
func (a *api) login(c *gin.Context) {
	var req dto.LoginRequest
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	secret, _ := c.Cookie(a.deviceCookieName())
	res, err := a.auth.Login(c.Request.Context(), services.LoginInput{
		Email: req.Email, Password: req.Password, Code: req.TOTPCode,
		RememberDevice: req.RememberDevice, DeviceSecret: secret, DeviceLabel: c.Request.UserAgent(),
	})
	if err != nil {
		a.fail(c, err)
		return
	}
	if res.ForgetDevice {
		a.clearDeviceCookie(c)
	}
	if res.MFARequired {
		c.JSON(http.StatusOK, dto.LoginResponse{Status: "mfa_required"})
		return
	}
	a.setAuthCookie(c, res.Token, res.ExpiresAt)
	out := dto.LoginResponse{
		Status: "ok", MFASetupRequired: res.MFASetupRequired, AccessToken: res.Token, ExpiresAt: &res.ExpiresAt,
	}
	u := toUserDTO(res.User)
	out.User = &u
	if res.DeviceSecret != "" {
		a.setDeviceCookie(c, res.DeviceSecret, res.DeviceExpiresAt)
		out.DeviceRemembered, out.DeviceExpiresAt = true, &res.DeviceExpiresAt
	}
	c.JSON(http.StatusOK, out)
}

// listDevices godoc
//
//	@Summary		Browsers remembered for this account
//	@Description	The signed-in person's remembered browsers that have not expired or been forgotten, newest first. current marks the browser asking. Remembering happens at sign-in (remember_device).
//	@Tags			auth
//	@Produce		json
//	@Success		200	{object}	dto.TrustedDevicesResponse
//	@Router			/api/v1/auth/devices [get]
func (a *api) listDevices(c *gin.Context) {
	secret, _ := c.Cookie(a.deviceCookieName())
	list, err := a.auth.Devices(c.Request.Context(), actorFrom(c), secret)
	if err != nil {
		a.fail(c, err)
		return
	}
	out := make([]dto.TrustedDeviceDTO, len(list))
	for i, d := range list {
		out[i] = dto.TrustedDeviceDTO{
			ID: d.ID, Label: d.Label, CreatedAt: d.CreatedAt, LastUsedAt: d.LastUsedAt, ExpiresAt: d.ExpiresAt, Current: d.Current,
		}
	}
	c.JSON(http.StatusOK, dto.TrustedDevicesResponse{Devices: out})
}

// forgetDevice godoc
//
//	@Summary		Forget a remembered browser
//	@Description	That browser is asked for an authenticator code again at its next sign-in. Only the signed-in person's own devices can be forgotten. Recorded in the audit log.
//	@Tags			auth
//	@Param			id	path	string	true	"Device id"
//	@Success		204
//	@Failure		404	{object}	dto.ErrorResponse
//	@Router			/api/v1/auth/devices/{id} [delete]
func (a *api) forgetDevice(c *gin.Context) {
	if err := a.auth.ForgetDevice(c.Request.Context(), actorFrom(c), c.Param("id")); err != nil {
		a.fail(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

// logout godoc
//
//	@Summary	Sign out
//	@Tags		auth
//	@Accept		json
//	@Success	204
//	@Router		/api/v1/auth/logout [post]
func (a *api) logout(c *gin.Context) {
	a.clearAuthCookie(c)
	c.Status(http.StatusNoContent)
}

// me godoc
//
//	@Summary	The signed-in user, their permissions and site scope
//	@Tags		auth
//	@Produce	json
//	@Success	200	{object}	dto.MeResponse
//	@Failure	401	{object}	dto.ErrorResponse
//	@Router		/api/v1/auth/me [get]
func (a *api) me(c *gin.Context) {
	actor := actorFrom(c)
	user, err := a.auth.Me(c.Request.Context(), actor)
	if err != nil {
		a.fail(c, err)
		return
	}
	perms := make([]string, 0, len(actor.Permissions))
	for p := range actor.Permissions {
		perms = append(perms, string(p))
	}
	ids := actor.SiteIDList()
	left, err := a.auth.RecoveryCodesLeft(c.Request.Context(), actor)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, dto.MeResponse{
		User: toUserDTO(user), Permissions: perms, AllSites: actor.AllSites, SiteIDs: ids,
		MFASetupRequired: actor.MFASetupRequired, RecoveryCodesLeft: left,
	})
}

// setupMFA godoc
//
//	@Summary		Start two-step verification setup
//	@Description	Returns a secret and an otpauth:// link to show as a QR code. Two-step verification turns on only after /auth/mfa/enable confirms a code.
//	@Tags			auth
//	@Accept			json
//	@Produce		json
//	@Success		200	{object}	dto.MFASetupResponse
//	@Router			/api/v1/auth/mfa/setup [post]
func (a *api) setupMFA(c *gin.Context) {
	setup, err := a.auth.SetupMFA(c.Request.Context(), actorFrom(c))
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, dto.MFASetupResponse{Secret: setup.Secret, OTPAuthURL: setup.URL})
}

// enableMFA godoc
//
//	@Summary		Confirm a code and turn on two-step verification
//	@Description	Returns ten one-time recovery codes. They are shown this once; only their hashes are kept. People whose role needs two-step verification can do nothing else until this succeeds.
//	@Tags			auth
//	@Accept			json
//	@Produce		json
//	@Param			body	body		dto.EnableMFARequest	true	"Code from the authenticator app"
//	@Success		200		{object}	dto.RecoveryCodesResponse
//	@Failure		401		{object}	dto.ErrorResponse
//	@Router			/api/v1/auth/mfa/enable [post]
func (a *api) enableMFA(c *gin.Context) {
	var req dto.EnableMFARequest
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	codes, err := a.auth.EnableMFA(c.Request.Context(), actorFrom(c), req.Code)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, dto.RecoveryCodesResponse{RecoveryCodes: codes})
}

// newRecoveryCodes godoc
//
//	@Summary		Replace the recovery codes
//	@Description	Needs a current authenticator code. The old codes stop working at once. The new ones are shown this once.
//	@Tags			auth
//	@Accept			json
//	@Produce		json
//	@Param			body	body		dto.EnableMFARequest	true	"Code from the authenticator app"
//	@Success		200		{object}	dto.RecoveryCodesResponse
//	@Failure		401		{object}	dto.ErrorResponse
//	@Router			/api/v1/auth/mfa/recovery-codes [post]
func (a *api) newRecoveryCodes(c *gin.Context) {
	var req dto.EnableMFARequest
	if err := bindJSON(c, &req); err != nil {
		a.fail(c, err)
		return
	}
	codes, err := a.auth.NewRecoveryCodes(c.Request.Context(), actorFrom(c), req.Code)
	if err != nil {
		a.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, dto.RecoveryCodesResponse{RecoveryCodes: codes})
}
