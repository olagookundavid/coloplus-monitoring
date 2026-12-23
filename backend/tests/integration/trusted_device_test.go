package integration

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"coloplus-backend/internal/domain"
)

// "Remember this device" skips the authenticator step and nothing else. The
// secret belongs to the person it was made for, a wrong password still fails,
// a forgotten device is asked for a code again, and a password change ends
// every remembered device (DECISIONS 105).
func TestTrustedDevice_SkipsOnlyTheCodeAndEndsWithAPasswordChange(t *testing.T) {
	s := newStack(t)
	email, id := s.seedUser(domain.RoleAdmin)
	otherEmail, _ := s.seedUser(domain.RoleAdmin)

	// signIn posts to the login route the way a browser would, carrying a remembered-device cookie.
	signIn := func(body map[string]any, cookie string) (reply, string) {
		b, _ := json.Marshal(body)
		req := httptest.NewRequest("POST", "/api/v1/auth/login", strings.NewReader(string(b)))
		req.Header.Set("Content-Type", "application/json")
		if cookie != "" {
			req.AddCookie(&http.Cookie{Name: cookieName + "_device", Value: cookie})
		}
		w := httptest.NewRecorder()
		s.handler.ServeHTTP(w, req)
		r := reply{Code: w.Code, Raw: w.Body.String(), Header: w.Header()}
		_ = json.Unmarshal(w.Body.Bytes(), &r.Body)
		for _, c := range w.Result().Cookies() {
			if c.Name == cookieName+"_device" {
				return r, c.Value
			}
		}
		return r, ""
	}
	pw := map[string]any{"email": email, "password": testPassword}
	withCode := func() map[string]any {
		return map[string]any{"email": email, "password": testPassword, "totp_code": s.codeFor(email), "remember_device": true}
	}

	// A correct code with the box ticked remembers this browser; the cookie is HttpOnly.
	r, secret := signIn(withCode(), "")
	s.expect(r, 200)
	if secret == "" || r.Body["device_remembered"] != true {
		t.Fatalf("a correct code with remember_device should remember the browser: %s", r.Raw)
	}
	if !strings.Contains(strings.Join(r.Header.Values("Set-Cookie"), ";"), "HttpOnly") {
		t.Fatal("the remembered-device cookie must be HttpOnly")
	}
	var stored string
	if err := s.pool.QueryRow(context.Background(), `SELECT token_hash FROM trusted_devices WHERE user_id = $1`, id).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if stored == secret {
		t.Fatal("the secret must be stored hashed, never in clear")
	}

	// With that cookie the password alone signs in. Without it, or with a wrong password, or as someone else, it does not.
	if r, _ := signIn(pw, secret); r.Code != 200 || r.Body["status"] != "ok" || r.str("access_token") == "" {
		t.Fatalf("a remembered browser should skip the code: %s", r.Raw)
	}
	if r, _ := signIn(pw, ""); r.Body["status"] != "mfa_required" {
		t.Fatalf("an unremembered browser must be asked for a code: %s", r.Raw)
	}
	s.expect(func() reply { r, _ := signIn(map[string]any{"email": email, "password": "wrong-Password-1"}, secret); return r }(), 401)
	if r, _ := signIn(map[string]any{"email": otherEmail, "password": testPassword}, secret); r.Body["status"] != "mfa_required" {
		t.Fatalf("one person's remembered browser must not skip another person's code: %s", r.Raw)
	}
	if n := s.countAudit("auth.device_remembered", id); n != 1 {
		t.Fatalf("remembering audited %d times, want 1", n)
	}

	// The person sees it, marked as the one in use, and can forget it.
	tok := s.login(email)
	list := s.call("GET", "/api/v1/auth/devices", nil, tok)
	devs := s.expect(list, 200).list("devices")
	if len(devs) != 1 {
		t.Fatalf("devices = %d, want 1: %s", len(devs), list.Raw)
	}
	deviceID := devs[0].(map[string]any)["id"].(string)
	s.expect(s.call("DELETE", "/api/v1/auth/devices/"+deviceID, nil, s.login(otherEmail)), 404) // not theirs
	s.expect(s.call("DELETE", "/api/v1/auth/devices/"+deviceID, nil, tok), 204)
	if r, _ := signIn(pw, secret); r.Body["status"] != "mfa_required" {
		t.Fatalf("a forgotten device must be asked for a code again: %s", r.Raw)
	}

	// A password change (or reset, or two-step reset) ends remembered devices
	// like it ends sessions, and the list stops showing them. The device is made
	// to predate the change by a minute, clear of the 2 s clock tolerance.
	_, secret = signIn(withCode(), "")
	if r, _ := signIn(pw, secret); r.Body["status"] != "ok" {
		t.Fatalf("the new device should work before the password changes: %s", r.Raw)
	}
	for _, q := range []string{
		`UPDATE users SET password_changed_at = now() WHERE id = $1`,
		`UPDATE trusted_devices SET created_at = created_at - interval '1 minute' WHERE user_id = $1`,
	} {
		if _, err := s.pool.Exec(context.Background(), q, id); err != nil {
			t.Fatal(err)
		}
	}
	if r, _ := signIn(pw, secret); r.Body["status"] != "mfa_required" {
		t.Fatalf("a password change must end remembered devices: %s", r.Raw)
	}
	if after := s.expect(s.call("GET", "/api/v1/auth/devices", nil, s.login(email)), 200); len(after.list("devices")) != 0 {
		t.Fatalf("a device that no longer counts is still listed: %s", after.Raw)
	}

	// A browser name that is not valid UTF-8, and longer than is kept, must not
	// fail a sign-in whose password and code were right.
	b, _ := json.Marshal(withCode())
	req := httptest.NewRequest("POST", "/api/v1/auth/login", strings.NewReader(string(b)))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "x"+strings.Repeat("é", 150)+"\xff")
	rec := httptest.NewRecorder()
	s.handler.ServeHTTP(rec, req)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"device_remembered":true`) {
		t.Fatalf("a malformed browser name broke the sign-in: %d %s", rec.Code, rec.Body.String())
	}
}
