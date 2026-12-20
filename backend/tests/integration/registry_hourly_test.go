package integration

import (
	"encoding/csv"
	"strings"
	"testing"
	"time"
)

// The hourly export is one row per site and hour from the registry's own
// entries: the hours add up to the outage the summary shows, a customer is sent
// a pending confirmation as up (up is up, DECISIONS 085, 088), the file is
// limited to a month and audited, and a person without export access gets 403.
func TestRegistryHourlyExport_MatchesTheRecordAndHidesPendingFromACustomer(t *testing.T) {
	w := newWorkflow(t)
	now := time.Now()
	yesterday := now.In(w.loc).AddDate(0, 0, -1).Format("2006-01-02")
	today := now.In(w.loc).Format("2006-01-02")
	w.expect(w.call("PUT", "/api/v1/sites/"+w.site+"/operations", map[string]any{"voltage_min": 215, "voltage_max": 235, "registry_started_on": yesterday}, w.admin), 200)
	events := "/api/v1/sites/" + w.site + "/registry/events"
	ago := func(d time.Duration) string { return now.Add(-d).UTC().Format(time.RFC3339) }

	// A 90-minute outage, then a pending confirmation that is still open.
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "down", "reason_code": "grid_outage", "occurred_at": ago(5 * time.Hour)}, w.reporter), 201)
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "up", "occurred_at": ago(5*time.Hour - 90*time.Minute)}, w.reporter), 201)
	w.expect(w.call("POST", events, map[string]any{"track": "status", "value": "pending_confirmation", "occurred_at": ago(30 * time.Minute)}, w.reporter), 201)

	url := "/api/v1/exports/hourly-uptime.csv?site_id=" + w.site + "&from=" + yesterday + "&to=" + today
	read := func(tok string) (map[string]int, [][]string) {
		recs, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(w.expect(w.call("GET", url, nil, tok), 200).Raw, "\xef\xbb\xbf"))).ReadAll()
		if err != nil {
			t.Fatal(err)
		}
		col := map[string]int{}
		for i, h := range recs[0] {
			col[h] = i
		}
		return col, recs[1:]
	}
	down, pending := 0, 0
	col, rows := read(w.supervisor)
	if len(rows) < 24 {
		t.Fatalf("expected at least a day of hours, got %d rows", len(rows))
	}
	for _, r := range rows {
		n := 0
		if r[col["minutes_down"]] != "" {
			for _, ch := range r[col["minutes_down"]] {
				n = n*10 + int(ch-'0')
			}
		}
		down += n
		if r[col["status"]] == "pending_confirmation" {
			pending++
		}
	}
	// Each hour is cut to whole minutes, so an outage over an hour change can lose one.
	if down < 88 || down > 90 {
		t.Fatalf("the hours add up to %d minutes down, want 90", down)
	}
	if pending == 0 {
		t.Fatal("staff should see the pending confirmation hour")
	}

	custCol, custRows := read(w.customer)
	for _, r := range custRows {
		if r[custCol["status"]] == "pending_confirmation" {
			t.Fatal("a customer is sent a pending confirmation")
		}
	}
	if strings.Contains(strings.ToLower(strings.Join(custRows[0], " ")), "assum") {
		t.Fatalf("a customer's hourly export talks about assumed time: %v", custRows[0])
	}

	w.expect(w.call("GET", url, nil, w.ot), 403)
	far := now.In(w.loc).AddDate(0, 0, -40).Format("2006-01-02")
	w.expect(w.call("GET", "/api/v1/exports/hourly-uptime.csv?site_id="+w.site+"&from="+far+"&to="+today, nil, w.supervisor), 400)
	if n := w.countAudit("export.hourly_uptime", "hourly_uptime:"+yesterday+":"+today); n < 2 {
		t.Fatalf("hourly exports were not audited: %d", n)
	}
}
