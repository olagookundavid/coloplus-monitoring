package integration

import (
	"encoding/csv"
	"strings"
	"testing"
	"time"
)

// The power consumption report (DECISIONS 107) groups the existing kW
// readings into a person-chosen interval: a reading made at a coarser
// interval than the chosen grouping cannot be counted in one of its finer
// buckets and is left out, rather than silently folded into a neighbour; the
// range is checked against the grouping's own day limit, told why rather
// than left to fail; the customer sees the screen (registry.detail), but
// only exports.create downloads the CSV, which is audited.
func TestPowerBreakdown_LeftOutReadingsRangeLimitsAndAccess(t *testing.T) {
	w := newWorkflow(t)
	w.exec(`DELETE FROM registry_power_readings WHERE site_id = $1`, w.site)

	now := time.Now().In(w.loc)
	day1 := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, w.loc).AddDate(0, 0, -2)
	day2 := day1.AddDate(0, 0, 1)

	// Day 1: a single hourly reading -- the system read less often then.
	w.exec(`INSERT INTO registry_power_readings
		(site_id, reading_at, period, kw, amps, kwh, range_min, range_max, amps_divisor, source, interval_minutes, up_minutes)
		VALUES ($1, $2, 'overnight', 2.5, 52.08, 2.5, 0, 1000, 48, 'generated', 60, 60)`, w.site, day1)
	// Day 2: a single 15-minute reading, at the system's current interval.
	w.exec(`INSERT INTO registry_power_readings
		(site_id, reading_at, period, kw, amps, kwh, range_min, range_max, amps_divisor, source, interval_minutes, up_minutes)
		VALUES ($1, $2, 'overnight', 3.0, 62.5, 0.75, 0, 1000, 48, 'generated', 15, 15)`, w.site, day2)

	from, to := day1.Format("2006-01-02"), day2.Format("2006-01-02")
	url := "/api/v1/sites/" + w.site + "/power/breakdown?from=" + from + "&to=" + to + "&every=15m"

	got := w.expect(w.call("GET", url, nil, w.supervisor), 200)
	if got.str("every") != "15m" || got.str("reading_interval_minutes") != "15" {
		t.Fatalf("every/reading_interval_minutes = %s/%s: %s", got.str("every"), got.str("reading_interval_minutes"), got.Raw)
	}
	lines := got.list("lines")
	if len(lines) == 0 {
		t.Fatalf("no lines: %s", got.Raw)
	}
	first := lines[0].(map[string]any)
	if first["readings"] != 0.0 || first["left_out_readings"] != 1.0 || first["kwh"] != nil {
		t.Fatalf("day 1's first line should show the hourly reading left out, not counted in it: %v", first)
	}
	var day2Line map[string]any
	for _, l := range lines {
		m := l.(map[string]any)
		if strings.HasPrefix(m["from"].(string), to) {
			day2Line = m
			break
		}
	}
	if day2Line == nil {
		t.Fatalf("no line starting on day 2 (%s): %s", to, got.Raw)
	}
	if day2Line["readings"] != 1.0 || day2Line["left_out_readings"] != 0.0 || day2Line["kwh"] != 0.75 {
		t.Fatalf("day 2's line should count the matching 15-minute reading: %v", day2Line)
	}
	total, _ := got.Body["total"].(map[string]any)
	if total["left_out_readings"] != 1.0 || total["readings"] != 1.0 || total["kwh"] != 0.75 {
		t.Fatalf("the total should count only the 15-minute reading, and the left-out hourly one apart: %v", total)
	}

	// Too long for 15 minutes (max 7 days): told why, not left to fail.
	far := day1.AddDate(0, 0, -10).Format("2006-01-02")
	w.expect(w.call("GET", "/api/v1/sites/"+w.site+"/power/breakdown?from="+far+"&to="+to+"&every=15m", nil, w.supervisor), 400)
	// Left out: the server picks the finest grouping that fits, and says which.
	picked := w.expect(w.call("GET", "/api/v1/sites/"+w.site+"/power/breakdown?from="+far+"&to="+to, nil, w.supervisor), 200)
	if picked.str("every") != "1h" {
		t.Fatalf("a range too long for 15m should auto-pick 1h, got %s", picked.str("every"))
	}

	// The customer sees the same screen (registry.detail); a reporter sees it
	// too but cannot download the CSV (needs exports.create); someone with no
	// scope on the site gets 404 on the screen (CanAccessSite) and 403 on the
	// CSV (exports.create is checked first, same as the hourly-uptime export).
	w.expect(w.call("GET", url, nil, w.customer), 200)
	w.expect(w.call("GET", url, nil, w.reporter), 200)
	w.expect(w.call("GET", url, nil, w.ot), 404)

	csvURL := "/api/v1/exports/power-breakdown.csv?site_id=" + w.site + "&from=" + from + "&to=" + to + "&every=15m"
	w.expect(w.call("GET", csvURL, nil, w.reporter), 403)
	w.expect(w.call("GET", csvURL, nil, w.ot), 403)

	r := w.expect(w.call("GET", csvURL, nil, w.supervisor), 200)
	recs, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(r.Raw, "\xef\xbb\xbf"))).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	col := map[string]int{}
	for i, h := range recs[0] {
		col[h] = i
	}
	rows := recs[1:]
	if len(rows) == 0 {
		t.Fatalf("no CSV rows: %s", r.Raw)
	}
	last := rows[len(rows)-1]
	if last[col["every"]] != "total" || last[col["kwh"]] != "0.75" {
		t.Fatalf("the CSV's last row should be the total, with the same figures: %v", last)
	}
	if rows[0][col["kwh"]] != "" {
		t.Fatalf("day 1's first row should be a blank cell, not 0: %v", rows[0])
	}
	if n := w.countAudit("export.power_breakdown", "power_breakdown:"+w.site+":"+from+":"+to+":15m"); n == 0 {
		t.Fatal("the CSV export was not audited")
	}
}
