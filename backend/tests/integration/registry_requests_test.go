package integration

import (
	"strings"
	"testing"
	"time"

	"coloplus-backend/internal/domain"
)

// What a customer can raise from the registry (DECISIONS 082): a dispute or a
// question about one outage or one finished day, with the same trust rules as
// every other customer view. Only outages of their own site and scope, one open
// dispute per outage, a withdrawn outage cannot be disputed, today cannot be
// disputed until it is over, a report is not "missing" until it is two days
// late, and the customer is never given the fault the outage was filed under.
func TestRegistryRequests_DisputeAndAskAboutAnOutageOrADay(t *testing.T) {
	w := newWorkflow(t)
	ago := func(d time.Duration) string { return time.Now().Add(-d).UTC().Format(time.RFC3339) }
	events := func(site string) string { return "/api/v1/sites/" + site + "/registry/events" }
	dispute := func(site string, body map[string]any, tok string) reply {
		return w.call("POST", "/api/v1/sites/"+site+"/disputes", body, tok)
	}
	ticket := func(site string, body map[string]any, tok string) reply {
		return w.call("POST", "/api/v1/sites/"+site+"/tickets", body, tok)
	}

	// A standing outage on the customer's site, filed under a staff-only fault.
	down := w.expect(w.call("POST", events(w.site), map[string]any{
		"track": "status", "value": "down", "occurred_at": ago(3 * time.Hour), "reason_code": "rect_tripped",
	}, w.reporter), 201)
	outage := down.str("incident", "id")

	// The customer is told the outage's reference and its component, never the
	// fault it was filed under (which also sits in the incident's title).
	for _, path := range []string{"/api/v1/registry/outages", "/api/v1/registry/board"} {
		got := w.expect(w.call("GET", path, nil, w.customer), 200)
		if strings.Contains(got.Raw, "Rectifier tripped") || !strings.Contains(got.Raw, "incident_ref") {
			t.Fatalf("%s leaks the fault, or lacks the reference: %s", path, got.Raw)
		}
	}
	if staff := w.expect(w.call("GET", "/api/v1/registry/outages", nil, w.supervisor), 200); !strings.Contains(staff.Raw, "Rectifier tripped") {
		t.Fatalf("staff should still see the fault: %s", staff.Raw)
	}

	// Disputing the outage: it names the days it covers, and the same outage
	// cannot be disputed twice while the first is open.
	body := map[string]any{"about_incident_id": outage, "category": "incorrect_outage", "title": "We had power", "description": "The site was on grid."}
	raised := w.expect(dispute(w.site, body, w.customer), 201)
	id := raised.str("id")
	if !strings.HasPrefix(raised.str("about_outage", "ref"), "INC-") || raised.str("period_from") == "" || raised.str("about_outage", "incident_id") != outage {
		t.Fatalf("the dispute should say which outage it is about: %s", raised.Raw)
	}
	w.expect(dispute(w.site, body, w.customer), 409)
	if staff := w.expect(w.call("GET", "/api/v1/disputes/"+id, nil, w.supervisor), 200); staff.str("dispute", "about_outage", "ref") != raised.str("about_outage", "ref") {
		t.Fatalf("staff must be able to find the outage a dispute is about: %s", staff.Raw)
	}

	// Scope: someone outside the site gets "not found"; an outage of another
	// site, a made-up one and a withdrawn one are refused with the same words.
	other := w.newSite(w.admin)
	elseEmail, _ := w.seedUser(domain.RoleCustomer, other)
	elsewhere := w.login(elseEmail)
	w.expect(dispute(w.site, map[string]any{"about_incident_id": outage, "category": "other", "title": "x"}, elsewhere), 404)
	foreign := w.expect(w.call("POST", events(other), map[string]any{
		"track": "status", "value": "down", "occurred_at": ago(2 * time.Hour), "reason_code": "grid_outage",
	}, w.admin), 201)
	w.expect(dispute(w.site, map[string]any{"about_incident_id": foreign.str("incident", "id"), "category": "other", "title": "x"}, w.customer), 400)
	w.expect(dispute(w.site, map[string]any{"about_incident_id": "00000000-0000-0000-0000-000000000000", "category": "other", "title": "x"}, w.customer), 400)
	w.expect(dispute(w.site, map[string]any{"about_incident_id": "not-an-id", "category": "other", "title": "x"}, w.customer), 400)
	w.expect(w.call("POST", "/api/v1/registry/events/"+foreign.str("event", "id")+"/void", map[string]any{"reason": "entered in error"}, w.admin), 200)
	w.expect(dispute(other, map[string]any{"about_incident_id": foreign.str("incident", "id"), "category": "other", "title": "x"}, elsewhere), 400)

	// Days: today is not over and not approved, so it cannot be disputed yet;
	// a report is not missing until it is two days late; a finished day can be
	// disputed, and the same day twice is refused.
	today, _ := w.reportDay(0)
	yesterday, _ := w.reportDay(1)
	threeDaysAgo, _ := w.reportDay(3)
	day := func(date, category string) map[string]any {
		return map[string]any{"period_from": date, "period_to": date, "category": category, "title": "Day " + date, "description": "x"}
	}
	w.expect(dispute(w.site, day(today, "incorrect_outage"), w.customer), 400)
	w.expect(dispute(w.site, day(yesterday, "missing_report"), w.customer), 400)
	w.expect(dispute(w.site, day(threeDaysAgo, "missing_report"), w.customer), 201)
	w.expect(dispute(w.site, day(threeDaysAgo, "missing_report"), w.customer), 409)
	w.expect(dispute(w.site, day(threeDaysAgo, "missing_report"), elsewhere), 404)

	// Asking a question about the same outage and a day: kept on the ticket and
	// shown to staff; a day in the future and another site's outage are refused,
	// and a retry with the same key lands on the same ticket.
	ask := map[string]any{
		"category": "power_outage", "priority": "medium", "subject": "Why was it down?", "description": "We would like to understand.",
		"about_incident_id": outage, "about_date": yesterday, "client_key": "ask-1",
	}
	asked := w.expect(ticket(w.site, ask, w.customer), 201)
	if asked.str("about_date") != yesterday || asked.str("about_outage", "ref") != raised.str("about_outage", "ref") {
		t.Fatalf("the ticket should keep what it is about: %s", asked.Raw)
	}
	if again := w.expect(ticket(w.site, ask, w.customer), 201); again.str("id") != asked.str("id") {
		t.Fatalf("a retry must return the same ticket: %s", again.Raw)
	}
	if staff := w.expect(w.call("GET", "/api/v1/tickets/"+asked.str("id"), nil, w.supervisor), 200); staff.str("ticket", "about_outage", "ref") == "" {
		t.Fatalf("staff must be able to find the outage a ticket is about: %s", staff.Raw)
	}
	tomorrow := time.Now().In(w.loc).AddDate(0, 0, 1).Format("2006-01-02")
	w.expect(ticket(w.site, map[string]any{"category": "other", "priority": "low", "subject": "s", "description": "d", "about_date": tomorrow}, w.customer), 400)
	w.expect(ticket(w.site, map[string]any{"category": "other", "priority": "low", "subject": "s", "description": "d", "about_incident_id": foreign.str("incident", "id")}, w.customer), 400)
}
