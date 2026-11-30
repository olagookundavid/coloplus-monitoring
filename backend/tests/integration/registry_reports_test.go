package integration

import (
	"context"
	"strings"
	"testing"
	"time"

	"coloplus-backend/internal/domain"
)

// From a site's registry start date its days close themselves (decision 083):
// the nightly job builds and approves the report from the registry as the
// system account, nobody drafts or approves it, what carried over midnight is
// said, time nobody entered stays assumed for the customer, a late entry gives
// the closed day a visible new revision (the earlier one is kept), and a second
// run changes nothing.
func TestRegistryReports_DaysCloseThemselvesAndLateChangesReviseVisibly(t *testing.T) {
	w := newWorkflow(t)
	ctx := context.Background()
	yesterday := time.Now().In(w.loc).AddDate(0, 0, -1)
	before := yesterday.AddDate(0, 0, -1)
	at := func(d time.Time, h, m int) string {
		return time.Date(d.Year(), d.Month(), d.Day(), h, m, 0, 0, w.loc).UTC().Format(time.RFC3339)
	}
	dayOf := func(d time.Time) string { return d.Format("2006-01-02") }
	events := "/api/v1/sites/" + w.site + "/registry/events"
	record := func(track, value, when, reason string) {
		body := map[string]any{"track": track, "value": value, "occurred_at": when}
		if reason != "" {
			body["reason_code"] = reason
		}
		w.expect(w.call("POST", events, body, w.supervisor), 201)
	}

	// The site goes down at 22:00 the day before yesterday and comes back at 03:00
	// yesterday; the generator runs from 04:00; it goes down again at 23:00.
	record("status", "down", at(before, 22, 0), "grid_outage")
	record("status", "up", at(yesterday, 3, 0), "")
	record("generator", "running", at(yesterday, 4, 0), "")
	record("status", "down", at(yesterday, 23, 0), "rect_tripped")

	// A draft the registry made before days closed themselves is left over for
	// yesterday: the close finishes it rather than leaving it stuck.
	w.exec(`INSERT INTO daily_reports (site_id, report_date, revision, status, author_id, source)
	        VALUES ($1, $2, 1, 'draft', $3, 'registry')`, w.site,
		time.Date(yesterday.Year(), yesterday.Month(), yesterday.Day(), 0, 0, 0, 0, time.UTC), domain.SystemUserID)

	sum, err := w.reports.CloseRegistryDays(ctx)
	if err != nil || sum.Created < 1 || sum.Finalised < 1 {
		t.Fatalf("close = %+v, %v; want the day before yesterday made and the leftover draft finished", sum, err)
	}

	reports := func() []map[string]any {
		var out []map[string]any
		for _, raw := range w.expect(w.call("GET", "/api/v1/daily-reports?site_id="+w.site, nil, w.supervisor), 200).list("reports") {
			out = append(out, raw.(map[string]any))
		}
		return out
	}
	find := func(date string, revision float64) map[string]any {
		for _, r := range reports() {
			if r["report_date"] == date && r["revision"] == revision {
				return r
			}
		}
		return nil
	}
	outageMinutes := func(r map[string]any) float64 {
		total := 0.0
		ivs, _ := r["intervals"].([]any)
		for _, raw := range ivs {
			iv := raw.(map[string]any)
			if iv["state"] == "outage" {
				s, _ := time.Parse(time.RFC3339, iv["start"].(string))
				e, _ := time.Parse(time.RFC3339, iv["end"].(string))
				total += e.Sub(s).Minutes()
			}
		}
		return total
	}

	// Yesterday is approved by the system, with nobody reviewing it, and says what
	// carried over midnight in both directions.
	rep := find(dayOf(yesterday), 1)
	if rep == nil || rep["status"] != "approved" || rep["source"] != "registry" || rep["author_name"] != "Coloplus (automatic)" || rep["reviewer_id"] != nil {
		t.Fatalf("yesterday's report = %v", rep)
	}
	notes, _ := rep["notes"].(string)
	if !strings.Contains(notes, "Carried over from "+before.Format("2 Jan")) || !strings.Contains(notes, "Still down at midnight") {
		t.Fatalf("notes = %q, want what carried over in and out", notes)
	}
	detail := w.expect(w.call("GET", "/api/v1/daily-reports/"+rep["id"].(string), nil, w.supervisor), 200)
	if got := outageMinutes(detail.Body["report"].(map[string]any)); got != 240 {
		t.Fatalf("outage minutes = %v, want 180 carried in and 60 at the end: %s", got, detail.Raw)
	}

	// Nobody checks, approves or corrects a closed registry day.
	id := rep["id"].(string)
	w.expect(w.call("POST", "/api/v1/daily-reports/"+id+"/submit", nil, w.reporter), 409)
	w.expect(w.call("POST", "/api/v1/daily-reports/"+id+"/approve", map[string]any{"comment": "ok"}, w.supervisor), 409)
	w.expect(w.call("POST", "/api/v1/daily-reports/"+id+"/corrections", map[string]any{"reason": "not right"}, w.reporter), 409)
	if inbox := w.expect(w.call("GET", "/api/v1/approvals?kind=daily_report", nil, w.supervisor), 200); inbox.str("total") != "0" {
		t.Fatalf("a closed registry day must not wait in the approvals inbox: %s", inbox.Raw)
	}

	// The customer sees both days from their approved reports; 	// the first entry stays assumed, and the flags say what carried over.
	view := func() map[string]map[string]any {
		out := map[string]map[string]any{}
		url := "/api/v1/sites/" + w.site + "/registry?from=" + dayOf(before) + "&to=" + dayOf(yesterday)
		for _, raw := range w.expect(w.call("GET", url, nil, w.customer), 200).list("days") {
			d := raw.(map[string]any)
			out[d["date"].(string)] = d
		}
		return out
	}
	days := view()
	first, second := days[dayOf(before)], days[dayOf(yesterday)]
	totals, _ := first["totals"].(map[string]any)
	if first["basis"] != "approved" || first["closed"] != true || first["continues_next_day"] != true || totals["downtime_minutes"] != 2.0*60 {
		// (a customer's totals carry no assumed minutes; see customer_view_test.go)
		t.Fatalf("the day before yesterday for the customer = %v", first)
	}
	if second["carried_over_from"] != dayOf(before) || second["continues_next_day"] != true || second["revision"] != 1.0 || second["revised_at"] != nil {
		t.Fatalf("yesterday for the customer = %v", second)
	}
	if !strings.Contains(w.expect(w.call("GET", "/api/v1/sites/"+w.site+"/registry?from="+dayOf(before)+"&to="+dayOf(yesterday), nil, w.customer), 200).Raw, "Rectifier") {
		t.Fatal("the customer sees the fault like everyone (DECISIONS 087)")
	}

	// The customer's copy of the report itself carries status only: no generator
	// hours and no serving source, which came from entries they never see.
	if raw := w.expect(w.call("GET", "/api/v1/daily-reports/"+id, nil, w.customer), 200).Raw; strings.Contains(raw, "generator_hours") || strings.Contains(raw, `"source":"generator"`) || strings.Contains(raw, `"source":"grid"`) {
		t.Fatalf("the customer's report shows generator or grid detail: %s", raw)
	}

	// A second run changes nothing: no new report, no new revision.
	count := len(reports())
	if _, err := w.reports.CloseRegistryDays(ctx); err != nil || len(reports()) != count {
		t.Fatalf("a second close must change nothing: %v, %d reports, was %d", err, len(reports()), count)
	}

	// A late entry that changes closed yesterday gives it a new revision, in the
	// same step, and keeps the first one as it was.
	record("generator", "stopped", at(yesterday, 12, 0), "")
	revised := find(dayOf(yesterday), 2)
	old := find(dayOf(yesterday), 1)
	if revised == nil || revised["status"] != "approved" || revised["supersedes_id"] != id || !strings.Contains(revised["correction_reason"].(string), "after the day closed") {
		t.Fatalf("revision 2 = %v", revised)
	}
	if old["status"] != "superseded" || old["generator_hours"] != 20.0 || revised["generator_hours"] != 8.0 {
		t.Fatalf("the first revision must stay as it was (20 h) and the new one say 8 h: %v / %v", old, revised)
	}
	if again := w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "up", "occurred_at": at(yesterday, 23, 30)}, w.supervisor), 201); again.str("event", "state") != "active" {
		t.Fatalf("restoring late in the day = %s", again.Raw)
	}
	got := find(dayOf(yesterday), 3)
	if got == nil {
		t.Fatal("a restoration entry for the closed day should give revision 3")
	}
	third := w.expect(w.call("GET", "/api/v1/daily-reports/"+got["id"].(string), nil, w.supervisor), 200)
	if m := outageMinutes(third.Body["report"].(map[string]any)); m != 210 {
		t.Fatalf("revision 3 outage minutes = %v, want 180 carried in and 30 before the restoration: %s", m, third.Raw)
	}
	if view()[dayOf(yesterday)]["revision"] != 3.0 || view()[dayOf(yesterday)]["revised_at"] == nil {
		t.Fatalf("the customer should see the latest revision and when it was made: %v", view()[dayOf(yesterday)])
	}
	// The site is up again, so the dashboard reads the registry, not report age.
	for _, raw := range w.expect(w.call("GET", "/api/v1/dashboard/overview?date="+dayOf(time.Now().In(w.loc)), nil, w.supervisor), 200).list("sites") {
		if row := raw.(map[string]any); row["site_id"] == w.site && row["condition"] != "available" {
			t.Fatalf("a registry site is never awaiting update: %v", row)
		}
	}
}
