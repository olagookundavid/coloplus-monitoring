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
	// job catch up: one hour, twelve slots, each inside its own period's range.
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
	if n := count(); n != 12 {
		t.Fatalf("readings after catching up = %d, want 12 (one hour of five-minute slots)", n)
	}
	var bad int
	if err := w.pool.QueryRow(t.Context(), `SELECT count(*) FROM registry_power_readings
		WHERE site_id = $1 AND (amps <> round(kw * 1000 / 48, 2) OR kwh <> round(kw * 5 / 60, 6) OR source <> 'generated')`, w.site).Scan(&bad); err != nil || bad != 0 {
		t.Fatalf("readings whose amps, kWh or source are wrong: %d (err %v)", bad, err)
	}
	// Running the job again makes nothing twice.
	if _, err := w.registry.GeneratePower(t.Context()); err != nil {
		t.Fatal(err)
	}
	if n := count(); n != 12 {
		t.Fatalf("readings after a second run = %d, want 12", n)
	}

	// The day's total is the sum of the readings, and a day in progress is not complete.
	today := w.expect(w.call("GET", "/api/v1/sites/"+w.site+"/power?date="+time.Now().In(w.loc).Format("2006-01-02"), nil, w.supervisor), 200)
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
