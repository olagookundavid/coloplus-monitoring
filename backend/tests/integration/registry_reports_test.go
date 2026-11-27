package integration

import (
	"context"
	"strings"
	"testing"
	"time"
)

// A site's reports come from the uptime registry from its start date (decision
// 077): the day is drafted from the entries, hand entry is refused for it, a
// second person still approves, and a registry change after approval is noticed
// without touching the approved figures.
func TestRegistryReports_DraftedFromTheRegistryAndStillApprovedByAnotherPerson(t *testing.T) {
	w := newWorkflow(t)
	day := time.Now().In(w.loc).AddDate(0, 0, -1)
	date := day.Format("2006-01-02")
	at := func(h, m int) string {
		return time.Date(day.Year(), day.Month(), day.Day(), h, m, 0, 0, w.loc).UTC().Format(time.RFC3339)
	}
	events := "/api/v1/sites/" + w.site + "/registry/events"
	record := func(value, when, reason string) {
		body := map[string]any{"track": "status", "value": value, "occurred_at": when}
		if reason != "" {
			body["reason_code"] = reason
		}
		w.expect(w.call("POST", events, body, w.supervisor), 201)
	}

	// Yesterday: down 10:00 to 11:30 with the generator running. The first entry
	// starts the site on the registry that day.
	record("down", at(10, 0), "rect_tripped")
	w.expect(w.call("POST", events, map[string]any{"track": "generator", "value": "running", "occurred_at": at(10, 5)}, w.supervisor), 201)
	w.expect(w.call("POST", events, map[string]any{"track": "generator", "value": "stopped", "occurred_at": at(11, 0)}, w.supervisor), 201)
	record("up", at(11, 30), "")

	// The reporter drafts the day from the registry; asking again returns the same report.
	url := "/api/v1/sites/" + w.site + "/daily-reports/from-registry"
	first := w.expect(w.call("POST", url, map[string]any{"date": date}, w.reporter), 201)
	if first.str("source") != "registry" || first.str("status") != "draft" || !strings.Contains(first.str("outage_reason"), "Rectifier tripped") {
		t.Fatalf("drafted report = %s", first.Raw)
	}
	outage := 0.0
	for _, raw := range first.list("intervals") {
		iv := raw.(map[string]any)
		if iv["state"] == "outage" {
			s, _ := time.Parse(time.RFC3339, iv["start"].(string))
			e, _ := time.Parse(time.RFC3339, iv["end"].(string))
			outage += e.Sub(s).Minutes()
		}
	}
	if outage != 90 || first.str("generator_hours") != "0.92" {
		t.Fatalf("outage minutes = %v and generator hours = %s, want 90 and 0.92: %s", outage, first.str("generator_hours"), first.Raw)
	}
	again := w.expect(w.call("POST", url, map[string]any{"date": date}, w.reporter), 200)
	if again.str("id") != first.str("id") {
		t.Fatalf("a repeat must return the same report: %s", again.Raw)
	}

	// Hand entry is refused for a registry day and still works for an earlier one.
	_, body := w.goodDay(1)
	w.expect(w.call("POST", "/api/v1/sites/"+w.site+"/daily-reports", body, w.reporter), 409)
	_, older := w.goodDay(3)
	w.expect(w.call("POST", "/api/v1/sites/"+w.site+"/daily-reports", older, w.reporter), 201)
	// A customer cannot ask for one, and neither can a reporter on no site.
	w.expect(w.call("POST", url, map[string]any{"date": date}, w.customer), 403)
	w.expect(w.call("POST", url, map[string]any{"date": date}, w.ot), 404)

	// The reporter checks and submits; only a different person approves.
	id := first.str("id")
	w.expect(w.call("POST", "/api/v1/daily-reports/"+id+"/submit", nil, w.reporter), 200)
	w.expect(w.call("POST", "/api/v1/daily-reports/"+id+"/approve", nil, w.reporter), 403)
	w.expect(w.call("POST", "/api/v1/daily-reports/"+id+"/approve", map[string]any{"comment": "ok"}, w.supervisor), 200)

	ctx := context.Background()
	changed, err := w.reports.ChangedAfterApproval(ctx, w.site, day)
	if err != nil || changed {
		t.Fatalf("nothing has changed since approval: %v %v", changed, err)
	}
	// A later registry change for the same day is noticed; the approved report stands.
	record("down", at(14, 0), "grid_outage")
	record("up", at(14, 20), "")
	changed, err = w.reports.ChangedAfterApproval(ctx, w.site, day)
	if err != nil || !changed {
		t.Fatalf("a registry change after approval should be flagged: %v %v", changed, err)
	}
	got := w.expect(w.call("GET", "/api/v1/daily-reports/"+id, nil, w.supervisor), 200)
	if got.str("report", "status") != "approved" || got.str("summary", "outage_minutes") != "90" {
		t.Fatalf("the approved report must not change: %s", got.Raw)
	}
}
