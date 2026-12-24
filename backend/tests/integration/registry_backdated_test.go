package integration

import (
	"encoding/csv"
	"math"
	"strings"
	"testing"
	"time"
)

// A downtime entered days after it happened (the owner's question, 24 December
// 2026): a field reporter adds a 30-minute outage from three days ago, it waits
// for a supervisor, and once approved it is in the day's record for every role,
// the summary, the hourly, daily and incident exports, and the power report,
// where the readings made while the site still read UP no longer count.
func TestRegistryBackdatedOutage_ThreeDaysAgoReachesEveryReportAndThePower(t *testing.T) {
	w := newWorkflow(t)
	ctx := t.Context()
	now := time.Now().In(w.loc)
	w.exec(`DELETE FROM registry_power_readings WHERE site_id = $1`, w.site)
	started := now.AddDate(0, 0, -5)
	w.expect(w.call("PUT", "/api/v1/sites/"+w.site+"/operations", map[string]any{"registry_started_on": started.Format("2006-01-02")}, w.admin), 200)

	// The site read UP all along: its days are closed and its readings made.
	if _, err := w.reports.CloseRegistryDays(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := w.registry.BackfillPower(ctx, []string{w.site}, started); err != nil {
		t.Fatal(err)
	}

	day := now.AddDate(0, 0, -3)
	date := day.Format("2006-01-02")
	down := time.Date(day.Year(), day.Month(), day.Day(), 10, 0, 0, 0, w.loc)
	up := down.Add(30 * time.Minute)

	dayOf := func(tok string) map[string]any {
		t.Helper()
		days := w.expect(w.call("GET", "/api/v1/sites/"+w.site+"/registry?from="+date+"&to="+date, nil, tok), 200).list("days")
		if len(days) != 1 {
			t.Fatalf("days for %s = %d, want 1", date, len(days))
		}
		return days[0].(map[string]any)
	}
	downtime := func(d map[string]any) float64 {
		totals, _ := d["totals"].(map[string]any)
		if totals == nil {
			t.Fatalf("the day has no figures: %v", d)
		}
		return totals["downtime_minutes"].(float64)
	}
	if got := downtime(dayOf(w.supervisor)); got != 0 {
		t.Fatalf("before the entry the day had %v minutes down", got)
	}

	// Entered by a field reporter three days late: it waits and counts for nothing yet.
	made := w.expect(w.call("POST", "/api/v1/sites/"+w.site+"/registry/past-outage", map[string]any{
		"from": down.UTC().Format(time.RFC3339), "to": up.UTC().Format(time.RFC3339),
		"reason_code": "grid_outage", "client_key": uniq("three-days"),
	}, w.reporter), 201)
	if made.Body["pending"] != true {
		t.Fatalf("a three-day-old outage from a reporter should wait for a supervisor: %s", made.Raw)
	}
	if got := downtime(dayOf(w.supervisor)); got != 0 {
		t.Fatalf("a waiting entry already counts: %v minutes down", got)
	}
	w.expect(w.call("POST", "/api/v1/registry/events/"+made.str("down", "id")+"/approve", map[string]any{}, w.supervisor), 200)

	// The day's record, for staff and the customer alike, and a new revision of the closed day.
	staffDay := dayOf(w.supervisor)
	if got := downtime(staffDay); got != 30 {
		t.Fatalf("staff see %v minutes down on %s, want 30", got, date)
	}
	if rev, _ := staffDay["revision"].(float64); rev < 2 {
		t.Fatalf("the closed day was not revised: revision %v", staffDay["revision"])
	}
	if got := downtime(dayOf(w.customer)); got != 30 {
		t.Fatalf("the customer sees %v minutes down on %s, want 30", got, date)
	}
	sum := w.expect(w.call("GET", "/api/v1/registry/summary?from="+date+"&to="+date+"&site_id="+w.site, nil, w.customer), 200)
	if got := sum.Body["totals"].(map[string]any)["downtime_minutes"].(float64); got != 30 {
		t.Fatalf("the summary has %v minutes down, want 30", got)
	}

	readCSV := func(url string) (map[string]int, [][]string) {
		t.Helper()
		recs, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(w.expect(w.call("GET", url, nil, w.supervisor), 200).Raw, "\xef\xbb\xbf"))).ReadAll()
		if err != nil {
			t.Fatal(err)
		}
		col := map[string]int{}
		for i, h := range recs[0] {
			col[h] = i
		}
		return col, recs[1:]
	}
	q := "?from=" + date + "&to=" + date + "&site_id=" + w.site

	col, rows := readCSV("/api/v1/exports/hourly-uptime.csv" + q)
	for _, r := range rows {
		want := ""
		if r[col["hour"]] == "10" {
			want = "30"
		}
		if got := r[col["minutes_down"]]; got != want && (want != "" || got != "0") {
			t.Fatalf("hourly export, hour %s: %q minutes down, want %q", r[col["hour"]], got, want)
		}
	}
	col, rows = readCSV("/api/v1/exports/daily-summaries.csv" + q)
	if len(rows) != 1 || rows[0][col["outage_minutes"]] != "30" || rows[0][col["report_revision"]] == "1" {
		t.Fatalf("daily export for %s: %v", date, rows)
	}
	col, rows = readCSV("/api/v1/exports/incidents.csv" + q)
	found := false
	for _, r := range rows {
		if r[col["started_at_utc"]] == down.UTC().Format(time.RFC3339) && r[col["duration_minutes"]] == "30" {
			found = true
		}
	}
	if !found {
		t.Fatalf("the incident export has no 30-minute outage from %s: %v", down, rows)
	}

	// The power report: no reading inside the outage, and the day adds up.
	pw := w.expect(w.call("GET", "/api/v1/sites/"+w.site+"/power?date="+date, nil, w.customer), 200)
	total := 0.0
	for _, raw := range pw.list("readings") {
		r := raw.(map[string]any)
		at, err := time.Parse(time.RFC3339, r["at"].(string))
		if err != nil {
			t.Fatal(err)
		}
		if !at.Before(down) && at.Before(up) {
			t.Fatalf("a reading at %s is inside the outage", at.In(w.loc).Format("15:04"))
		}
		total += r["kwh"].(float64)
	}
	summary := pw.Body["summary"].(map[string]any)
	if math.Abs(summary["total_kwh"].(float64)-total) > 0.001 || summary["complete"] != true {
		t.Fatalf("the power day after the outage: %v (readings add up to %v)", summary, total)
	}
	br := w.expect(w.call("GET", "/api/v1/sites/"+w.site+"/power/breakdown?from="+date+"&to="+date+"&every=1h", nil, w.customer), 200)
	for _, raw := range br.list("lines") {
		l := raw.(map[string]any)
		from, _ := time.Parse(time.RFC3339, l["from"].(string))
		if from.Equal(down) && (l["up_minutes"].(float64) != 30 || l["readings"] != l["expected_readings"] || l["complete"] != true) {
			t.Fatalf("the 10:00 hour of the power report: %v", l)
		}
	}
}
