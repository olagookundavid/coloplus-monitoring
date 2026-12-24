package integration

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"coloplus-backend/internal/domain"
)

// The same check-in sent several times at once, with downtime and no `to`, is
// one check-in: every copy gets it back. The twins wait on the site lock while
// the first commits, and must find it there rather than work out a new span that
// their downtime no longer fits (DECISIONS 106).
func TestRegistryCheckin_SimultaneousRetriesAreOneCheckin(t *testing.T) {
	w := newWorkflow(t)
	now := time.Now()
	yesterday := now.In(w.loc).AddDate(0, 0, -1).Format("2006-01-02")
	w.expect(w.call("PUT", "/api/v1/sites/"+w.site+"/operations", map[string]any{"registry_started_on": yesterday}, w.admin), 200)
	ago := func(d time.Duration) string { return now.Add(-d).UTC().Format(time.RFC3339) }
	// Tracked to 40 minutes ago first, so the twins' span is the last 40 minutes
	// and the downtime falls inside it at any time of day, midnight included.
	w.expect(w.call("POST", "/api/v1/sites/"+w.site+"/registry/check-in", map[string]any{"to": ago(40 * time.Minute)}, w.reporter), 201)
	body := map[string]any{
		"client_key": uniq("twin"),
		"outages":    []any{map[string]any{"from": ago(30 * time.Minute), "to": ago(20 * time.Minute), "reason_code": "grid_outage"}},
	}

	const copies = 6
	replies := make([]reply, copies)
	var wg sync.WaitGroup
	for i := range copies {
		wg.Add(1)
		go func() {
			defer wg.Done()
			replies[i] = w.call("POST", "/api/v1/sites/"+w.site+"/registry/check-in", body, w.reporter)
		}()
	}
	wg.Wait()

	ids := map[string]bool{}
	for _, r := range replies {
		if r.Code != 201 && r.Code != 200 {
			t.Fatalf("a copy was answered %d: %s", r.Code, r.Raw)
		}
		ids[r.str("checkin", "id")] = true
	}
	if len(ids) != 1 {
		t.Fatalf("%d check-ins made from one request sent %d times", len(ids), copies)
	}
	var outages int
	if err := w.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM registry_events WHERE site_id = $1 AND value = 'down'`, w.site).Scan(&outages); err != nil {
		t.Fatal(err)
	}
	if outages != 1 {
		t.Fatalf("the downtime was written %d times", outages)
	}
}

// Remembering more browsers at once than the cap still leaves at most
// domain.MaxTrustedDevices usable (DECISIONS 105).
func TestTrustedDevice_CapHoldsUnderSimultaneousSignIns(t *testing.T) {
	s := newStack(t)
	email, id := s.seedUser(domain.RoleAdmin)
	body, _ := json.Marshal(map[string]any{
		"email": email, "password": testPassword, "totp_code": s.codeFor(email), "remember_device": true,
	})

	const browsers = domain.MaxTrustedDevices + 4
	codes := make([]int, browsers)
	var wg sync.WaitGroup
	for i := range browsers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			req := httptest.NewRequest("POST", "/api/v1/auth/login", strings.NewReader(string(body)))
			req.Header.Set("Content-Type", "application/json")
			rec := httptest.NewRecorder()
			s.handler.ServeHTTP(rec, req)
			codes[i] = rec.Code
		}()
	}
	wg.Wait()
	for _, c := range codes {
		if c != 200 {
			t.Fatalf("sign-in answered %d", c)
		}
	}

	var usable, made int
	if err := s.pool.QueryRow(context.Background(),
		`SELECT count(*) FILTER (WHERE revoked_at IS NULL), count(*) FROM trusted_devices WHERE user_id = $1`, id).
		Scan(&usable, &made); err != nil {
		t.Fatal(err)
	}
	if made != browsers || usable != domain.MaxTrustedDevices {
		t.Fatalf("made %d, usable %d; want %d made and %d usable", made, usable, browsers, domain.MaxTrustedDevices)
	}
}
