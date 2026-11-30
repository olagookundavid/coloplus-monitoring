package integration

import (
	"context"
	"testing"
	"time"
)

// The range summary behind the Past reports view adds the registry's finished
// days up across sites. Staff read the registry's own figures, which match a
// site's day view; a customer only counts days with an approved report, so a
// day that has not closed adds no figures and says so; a region with no sites
// is a gap and not a zero; dates and scope are checked. The outage list's total
// is the whole count and takes a region, and the report list takes a source.
func TestRegistrySummary_StaffCustomerScopeAndFilters(t *testing.T) {
	w := newWorkflow(t)
	ctx := context.Background()
	yesterday := time.Now().In(w.loc).AddDate(0, 0, -1)
	before := yesterday.AddDate(0, 0, -1)
	dayOf := func(d time.Time) string { return d.Format("2006-01-02") }
	at := func(h, m int) string {
		return time.Date(yesterday.Year(), yesterday.Month(), yesterday.Day(), h, m, 0, 0, w.loc).UTC().Format(time.RFC3339)
	}
	events := "/api/v1/sites/" + w.site + "/registry/events"
	record := func(track, value, when, reason string) {
		body := map[string]any{"track": track, "value": value, "occurred_at": when}
		if reason != "" {
			body["reason_code"] = reason
		}
		w.expect(w.call("POST", events, body, w.supervisor), 201)
	}
	// Two outages yesterday, 10:00 to 12:00 and 14:00 to 15:00, and the generator
	// running for two hours.
	record("status", "down", at(10, 0), "grid_outage")
	record("status", "up", at(12, 0), "")
	record("generator", "running", at(10, 0), "")
	record("generator", "stopped", at(12, 0), "")
	record("status", "down", at(14, 0), "rect_tripped")
	record("status", "up", at(15, 0), "")

	region := w.expect(w.call("GET", "/api/v1/sites/"+w.site, nil, w.admin), 200).str("region")
	summary := func(token, query string, code int) reply {
		return w.expect(w.call("GET", "/api/v1/registry/summary?"+query, nil, token), code)
	}
	query := "site_id=" + w.site + "&from=" + dayOf(before) + "&to=" + dayOf(yesterday)
	day := func(r reply, date string) map[string]any {
		for _, raw := range r.list("days") {
			if d := raw.(map[string]any); d["date"] == date {
				return d
			}
		}
		t.Fatalf("no %s in %s", date, r.Raw)
		return nil
	}

	// Before the day closes a customer's figures are empty and say why, while
	// staff already read the registry. The day before the site started on the
	// registry is a gap: no site counted, no availability, never zero.
	cust := summary(w.customer, query, 200)
	if d := day(cust, dayOf(yesterday)); d["sites"] != 1.0 || d["closing_sites"] != 1.0 || d["closed_sites"] != 0.0 || d["downtime_minutes"] != 0.0 || d["availability_percent"] != nil {
		t.Fatalf("customer before the close = %v", d)
	}
	if d := day(cust, dayOf(before)); d["sites"] != 0.0 || d["availability_percent"] != nil {
		t.Fatalf("a day before the registry should be a gap: %v", d)
	}
	staff := summary(w.supervisor, query, 200)
	sd := day(staff, dayOf(yesterday))
	if sd["downtime_minutes"] != 180.0 || sd["outages"] != 2.0 || sd["assumed_minutes"] != 600.0 || sd["generator_hours"] != 2.0 {
		t.Fatalf("staff day = %v", sd)
	}

	// Staff totals match the site's own day view.
	view := w.expect(w.call("GET", "/api/v1/sites/"+w.site+"/registry?from="+dayOf(yesterday)+"&to="+dayOf(yesterday), nil, w.supervisor), 200)
	vt := view.list("days")[0].(map[string]any)["totals"].(map[string]any)
	if vt["downtime_minutes"] != sd["downtime_minutes"] || vt["availability_percent"] != sd["availability_percent"] {
		t.Fatalf("the summary day %v does not match the day view %v", sd, vt)
	}
	totals := staff.Body["totals"].(map[string]any)
	if totals["outages"] != 2.0 || totals["mttr_minutes"] != 90.0 || totals["sites"] != 1.0 || totals["downtime_minutes"] != 180.0 {
		t.Fatalf("totals = %v", totals)
	}
	if top := staff.list("top_sites"); len(top) != 1 || top[0].(map[string]any)["site_id"] != w.site {
		t.Fatalf("top sites = %s", staff.Raw)
	}

	// Once the day has closed the customer's figures come from the approved
	// report and equal the staff's, with no generator figure.
	if _, err := w.reports.CloseRegistryDays(ctx); err != nil {
		t.Fatal(err)
	}
	cust = summary(w.customer, query, 200)
	cd := day(cust, dayOf(yesterday))
	if cd["closed_sites"] != 1.0 || cd["closing_sites"] != 0.0 || cd["downtime_minutes"] != 180.0 || cd["assumed_minutes"] != 600.0 {
		t.Fatalf("customer after the close = %v", cd)
	}
	if _, has := cd["generator_hours"]; has {
		t.Fatalf("a customer must not get generator hours: %v", cd)
	}

	// A region with no site is a gap; the site's own region finds it.
	if d := day(summary(w.supervisor, "region=Nowhere&site_id="+w.site+"&from="+dayOf(yesterday)+"&to="+dayOf(yesterday), 200), dayOf(yesterday)); d["sites"] != 0.0 || d["availability_percent"] != nil {
		t.Fatalf("an empty region should be a gap: %v", d)
	}
	if d := day(summary(w.supervisor, "region="+region+"&site_id="+w.site+"&from="+dayOf(yesterday)+"&to="+dayOf(yesterday), 200), dayOf(yesterday)); d["sites"] != 1.0 {
		t.Fatalf("the site's region should count it: %v", d)
	}

	// Scope and dates are checked.
	other := w.newSite(w.admin)
	summary(w.customer, "site_id="+other+"&from="+dayOf(before)+"&to="+dayOf(yesterday), 404)
	summary(w.supervisor, "from="+dayOf(before), 400)
	summary(w.supervisor, "from="+dayOf(before)+"&to="+time.Now().In(w.loc).Format("2006-01-02"), 400) // today is not finished
	summary(w.supervisor, "from="+dayOf(yesterday.AddDate(0, 0, -92))+"&to="+dayOf(yesterday), 400)    // 93 days
	summary(w.supervisor, query+"&limit=0", 400)
	summary(w.supervisor, query+"&limit=51", 400)
	w.expect(w.call("GET", "/api/v1/registry/summary?"+query, nil, w.reporter), 200)

	// The outage list: total is the whole count, not the page, and a region narrows it.
	outages := "/api/v1/registry/outages?site_id=" + w.site + "&from=" + dayOf(before) + "&to=" + dayOf(yesterday)
	page := w.expect(w.call("GET", outages+"&limit=1", nil, w.supervisor), 200)
	if page.str("total") != "2" || len(page.list("outages")) != 1 {
		t.Fatalf("outages page = %s", page.Raw)
	}
	if none := w.expect(w.call("GET", outages+"&region=Nowhere", nil, w.supervisor), 200); none.str("total") != "0" {
		t.Fatalf("an empty region should list nothing: %s", none.Raw)
	}
	if some := w.expect(w.call("GET", outages+"&region="+region, nil, w.customer), 200); some.str("total") != "2" {
		t.Fatalf("the site's region should list both: %s", some.Raw)
	}

	// Reports list by source; a day range of 92 days is accepted, 93 is not.
	reg := w.expect(w.call("GET", "/api/v1/daily-reports?site_id="+w.site+"&source=registry", nil, w.supervisor), 200)
	if len(reg.list("reports")) == 0 {
		t.Fatalf("the closed day should be a registry report: %s", reg.Raw)
	}
	for _, raw := range reg.list("reports") {
		if raw.(map[string]any)["source"] != "registry" {
			t.Fatalf("source=registry returned %v", raw)
		}
	}
	for _, raw := range w.expect(w.call("GET", "/api/v1/daily-reports?site_id="+w.site+"&source=manual", nil, w.supervisor), 200).list("reports") {
		if raw.(map[string]any)["source"] == "registry" {
			t.Fatalf("source=manual returned a registry report: %v", raw)
		}
	}
	w.expect(w.call("GET", "/api/v1/daily-reports?source=other", nil, w.supervisor), 400)
	long := "/api/v1/sites/" + w.site + "/registry?to=" + dayOf(yesterday) + "&from="
	w.expect(w.call("GET", long+dayOf(yesterday.AddDate(0, 0, -91)), nil, w.supervisor), 200)
	w.expect(w.call("GET", long+dayOf(yesterday.AddDate(0, 0, -92)), nil, w.supervisor), 400)
}
