package integration

import (
	"math"
	"testing"
	"time"
)

// The kW model end to end (DECISIONS 101): five fixed periods whose kW ranges are
// the only thing an owner sets, one generated reading per five-minute slot that
// is never made twice, amps and kWh worked out from the reading, and a day's
// total that is the sum of its readings.
func TestPower_RangesAreTheOnlyInputAndReadingsAreNeverDuplicated(t *testing.T) {
	w := newWorkflow(t)
	ranges := "/api/v1/sites/" + w.site + "/power-ranges"

	got := w.expect(w.call("GET", ranges, nil, w.admin), 200)
	periods := got.list("periods")
	if got.str("complete") != "true" || len(periods) != 5 {
		t.Fatalf("a live site has all five ranges: %s", got.Raw)
	}
	if p := periods[2].(map[string]any); p["period"] != "peak" || p["start_hour"].(float64) != 11 || p["end_hour"].(float64) != 17 || p["min_amps"].(float64) != 72.92 {
		t.Fatalf("peak = %v, want 11 to 17 and 72.92 A at its minimum", p)
	}

	// The hours and the amps are not the owner's to send, and every period is needed.
	body := samplePowerRanges()
	body["periods"].([]map[string]any)[0]["start_hour"] = 1
	w.expect(w.call("PUT", ranges, body, w.admin), 400)
	w.expect(w.call("PUT", ranges, map[string]any{"periods": []map[string]any{{"period": "peak", "min_kw": 9, "max_kw": 3}}}, w.admin), 400)
	w.expect(w.call("PUT", ranges, samplePowerRanges(), w.reporter), 403)

	// The slot the site went live in has its reading; take it away and let the
	// job catch up: one hour, four quarter hours, each inside its own period's range.
	w.exec(`DELETE FROM registry_power_readings WHERE site_id = $1`, w.site)
	if _, err := w.registry.GeneratePower(t.Context()); err != nil {
		t.Fatal(err)
	}
	count := func() (n int) {
		if err := w.pool.QueryRow(t.Context(), `SELECT count(*) FROM registry_power_readings WHERE site_id = $1`, w.site).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := count(); n != 4 {
		t.Fatalf("readings after catching up = %d, want 4 (one hour of quarter hours)", n)
	}
	var bad int
	if err := w.pool.QueryRow(t.Context(), `SELECT count(*) FROM registry_power_readings
		WHERE site_id = $1 AND (amps <> round(kw * 1000 / 48, 2) OR kwh <> round(kw * up_minutes / 60, 6) OR source <> 'generated' OR interval_minutes <> 15 OR up_minutes <> 15)`, w.site).Scan(&bad); err != nil || bad != 0 {
		t.Fatalf("readings whose amps, kWh or source are wrong: %d (err %v)", bad, err)
	}
	// Running the job again makes nothing twice.
	if _, err := w.registry.GeneratePower(t.Context()); err != nil {
		t.Fatal(err)
	}
	if n := count(); n != 4 {
		t.Fatalf("readings after a second run = %d, want 4", n)
	}

	// The other two options: every hour (three slots caught up) and once a day (the
	// last three days, each with period "day", all 24 hours, kWh = kW x 24).
	for _, c := range []struct {
		every    time.Duration
		minutes  int
		wantRows int
	}{{time.Hour, 60, 3}, {24 * time.Hour, 1440, 3}} {
		w.registry.WithPowerInterval(c.every)
		w.exec(`DELETE FROM registry_power_readings WHERE site_id = $1`, w.site)
		if _, err := w.registry.GeneratePower(t.Context()); err != nil {
			t.Fatal(err)
		}
		var rows, wrong int
		if err := w.pool.QueryRow(t.Context(), `SELECT count(*),
			count(*) FILTER (WHERE interval_minutes <> $2::int OR up_minutes <> $2::int OR kwh <> round(kw * $2::int / 60.0, 6)
			                  OR amps <> round(kw * 1000 / 48, 2) OR (period = 'day') <> ($2::int = 1440))
			FROM registry_power_readings WHERE site_id = $1`, w.site, c.minutes).Scan(&rows, &wrong); err != nil {
			t.Fatal(err)
		}
		if rows != c.wantRows || wrong != 0 {
			t.Fatalf("every %v: %d readings (want %d), %d with the wrong interval, energy, amps or period", c.every, rows, c.wantRows, wrong)
		}
	}
	w.registry.WithPowerInterval(15 * time.Minute)
	w.exec(`DELETE FROM registry_power_readings WHERE site_id = $1`, w.site)
	if _, err := w.registry.GeneratePower(t.Context()); err != nil {
		t.Fatal(err)
	}

	// The day's total is the sum of the readings, and a day in progress is not complete.
	// Today expects only the slots finished so far, not all 96: a reading short of
	// that is really missing, not merely still to come.
	finished := func() int {
		now := time.Now().In(w.loc)
		midnight := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, w.loc)
		return int(now.Sub(midnight) / (15 * time.Minute))
	}
	before := finished()
	today := w.expect(w.call("GET", "/api/v1/sites/"+w.site+"/power?date="+time.Now().In(w.loc).Format("2006-01-02"), nil, w.supervisor), 200)
	if exp := int(today.Body["summary"].(map[string]any)["expected_readings"].(float64)); exp != before && exp != finished() {
		t.Fatalf("expected_readings today = %d, want the %d slots finished so far", exp, before)
	}
	sum := 0.0
	for _, r := range today.list("readings") {
		sum += r.(map[string]any)["kwh"].(float64)
	}
	if total := today.Body["summary"].(map[string]any)["total_kwh"].(float64); math.Abs(total-sum) > 0.001 {
		t.Fatalf("total_kwh = %v but the readings add up to %v", total, sum)
	}
	if today.Body["summary"].(map[string]any)["complete"] != false {
		t.Fatalf("a day in progress must not be complete: %s", today.Raw)
	}
}

// BackfillPower (decision 107, for make seed) makes the same readings
// GeneratePower would have, over a closed historical window: it reads the
// site's own registry history to skip a slot the site was down for all of,
// and running it again over the same window makes nothing twice.
func TestPowerBackfill_SkipsDownTimeAndNeverDuplicates(t *testing.T) {
	w := newWorkflow(t)
	w.exec(`DELETE FROM registry_power_readings WHERE site_id = $1`, w.site)

	now := time.Now().In(w.loc)
	started := now.AddDate(0, 0, -5).Format("2006-01-02")
	w.expect(w.call("PUT", "/api/v1/sites/"+w.site+"/operations", map[string]any{"registry_started_on": started}, w.admin), 200)

	// Three days ago, 02:00 to 04:00: two hours down. A supervisor already
	// holds registry.approve, so this old a pair is active immediately, not
	// left pending.
	down := time.Date(now.Year(), now.Month(), now.Day(), 2, 0, 0, 0, w.loc).AddDate(0, 0, -3)
	up := down.Add(2 * time.Hour)
	w.expect(w.call("POST", "/api/v1/sites/"+w.site+"/registry/past-outage", map[string]any{
		"from": down.UTC().Format(time.RFC3339), "to": up.UTC().Format(time.RFC3339),
		"reason_code": "grid_outage", "client_key": uniq("backfill"),
	}, w.supervisor), 201)

	since := now.AddDate(0, 0, -4)
	n, err := w.registry.BackfillPower(t.Context(), []string{w.site}, since)
	if err != nil {
		t.Fatal(err)
	}
	if n == 0 {
		t.Fatalf("backfill made no readings")
	}

	var inDown, totalFirst int
	if err := w.pool.QueryRow(t.Context(), `SELECT count(*) FROM registry_power_readings
		WHERE site_id = $1 AND reading_at >= $2 AND reading_at < $3`, w.site, down, up).Scan(&inDown); err != nil {
		t.Fatal(err)
	}
	if inDown != 0 {
		t.Fatalf("readings during the two down hours = %d, want 0", inDown)
	}
	if err := w.pool.QueryRow(t.Context(), `SELECT count(*) FROM registry_power_readings WHERE site_id = $1`, w.site).Scan(&totalFirst); err != nil {
		t.Fatal(err)
	}

	again, err := w.registry.BackfillPower(t.Context(), []string{w.site}, since)
	if err != nil {
		t.Fatal(err)
	}
	if again != 0 {
		t.Fatalf("a second backfill over the same window made %d more readings, want 0", again)
	}
	var totalSecond int
	if err := w.pool.QueryRow(t.Context(), `SELECT count(*) FROM registry_power_readings WHERE site_id = $1`, w.site).Scan(&totalSecond); err != nil {
		t.Fatal(err)
	}
	if totalSecond != totalFirst {
		t.Fatalf("readings after a second backfill = %d, want %d (unchanged)", totalSecond, totalFirst)
	}
}
