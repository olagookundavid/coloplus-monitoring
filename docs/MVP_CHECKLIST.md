# Coloplus MVP checklist

Backend status against the PRD (v1.1, 24 Oct 2026), section 12 "MVP build" and the acceptance tests AT01 to AT11. Updated 3 Nov 2026, after the go-live defaults (DECISIONS 068). Update this file in the same change that finishes an item.

- `[x]` built, lint clean, and the risky parts have tests
- `[~]` built in the recommended form; the rule or number still needs the customer's or the owner's manager's confirmation, or part of it is left out (the line says which)
- `[ ]` not done. A tag says why: **partial** (some of it exists), **needs input** (waiting on a decision, credential or domain from outside), **new dependency** (needs your yes before I start)
- The PRD's "recommended first release" (section 13) is marked **FR** where an item belongs to it: site condition, a complete fault register, downtime, accountability and recovery updates, with energy and fuel estimates only where inputs are adequate.

## 0. Readiness for first release (3 Nov 2026)

The backend is complete for the PRD's recommended first release (site condition, fault register, downtime, accountability and recovery updates). Every open question that only needed a setting now carries the recommended answer (DECISIONS 068). What stands between this and real use is not backend code:

1. **Resend sending domain verified and the live key in the server's `.env`** (A5, A6, B5). Without it no invitation or alert email leaves the system.
2. **Server `.env` edited** to take the new defaults (`WEEKLY_DIGEST_ENABLED=true`, `SLA_TARGET_PERCENT=99.5`, `RETENTION_ENABLED=true`), if it was copied from the old example.
3. **Backups of `coloplus` to R2 (B7) and one restore run (E6)**, then UptimeRobot (E3).
4. **Real sites loaded** (`POST /sites/import`) and users invited.
5. **The front end** covering the screens in `docs/FRONTEND.md`.

Not in the first release by decision: formula versions, estimated energy, XLSX/PDF, provisional view of unapproved entries.

## 1. Foundations

- [x] Hexagonal Go API, constructor injection, layer rules enforced by lint and an architecture test
- [x] Config read once, validated at boot, production guards (Swagger off, CORS list, rate limit, real mailer, https base URL)
- [x] One pgxpool, one HTTP client per provider, bounded worker pool, graceful shutdown order
- [x] Forward-only goose migrations (7), `api migrate` as a separate step
- [x] Cron scheduler with its jobs (email dispatch, incident alerts, acceptance alerts and the later ones listed in `backend/CLAUDE.md`)
- [x] Append-only audit log (database trigger), batched for low-risk events, written in the same transaction for approvals, corrections, publications, disputes
- [x] Rate limiting (tighter on sign-in and recovery), CORS allow-list, security headers, JSON-only writes (CSRF guard)
- [x] Swagger generated at build (`make swag`); `make openapi` writes the committed contract `docs/api/swagger.json` for the front end (Swagger 2.0)
- [x] Site has a responsible team (a team name, shown to the customer; never a person)
- [x] Dockerfile and a CI workflow; CI is green on GitHub (lint, unit, integration against Postgres, build, deploy)
- [x] Production Docker Compose, Caddy and Cloudflare are live at `api.remotems.com` (front end `www.remotems.com`)
- [x] Deploy pipeline: a push to main tests, builds to ghcr.io and deploys over a forced-command SSH key, running migrations first; a docs-only or front-end-only push does not deploy
- [ ] Backups to R2 and a restore exercise (AT11): step B7 in `deploy/CHECKLIST.md` (extend the server's backup script to dump `coloplus`) is the owner's to do on the server
- [ ] UptimeRobot on `/healthcheck`: step E3 in `deploy/CHECKLIST.md`, the owner's to do

## 2. People and access (PRD 4)

- [x] Email and password sign-in, lockout after 5 failures, session in an HttpOnly cookie, deactivation takes effect on the next request
- [x] Sign-in lasts seven days (DECISIONS 098) and "Remember this device" skips the authenticator code for 90 days on a browser the person chose, forgotten at once by them or by a password change (DECISIONS 105). Backend done; the tick box and device list are in `docs/FRONTEND.md`
- [x] Roles map to permissions in the database: administrator, field reporter, supervisor, **customer** (one customer role, DECISIONS 071 and 080)
- [x] Site scope on every endpoint; out-of-scope ids answer 404 so ids cannot be probed
- [x] User administration and site assignments
- [x] Invitation and password-reset links by email (single use, expiring, a password change ends older sessions)
- [x] Authenticator-app (TOTP) setup and use, secrets encrypted at rest
- [x] **Enforced** two-step sign-in for administrators, supervisors and all customer users: until enrolled they hold no permissions (DECISIONS 038). Confirm the role list with the customer *Amended (DECISIONS 091): for now only the administrator role requires it; the administrator can require it of any role again from Roles and access, and anyone who enrolled is still asked for the code.*
- [x] Recovery codes for a lost phone (one-time, hashed, emailed on use), regenerate, administrator or console reset of a lost second step
- [ ] Model administrator role (drafts formulas; separate approver). Arrives with the formula engine
- [x] Management / auditor role (`auditor`: sites, reports and audit log within assigned sites, nothing editable, two-step sign-in required; DECISIONS 045)

## 3. Sites (PRD 6)

- [x] Site master record: immutable id, the customer and Coloplus codes (duplicates refused), name, address, region and state, type, installed power sources, service window, freshness threshold, status (pending acceptance, active, suspended), commissioning date, coordinates
- [x] Site directory with search by either code and name, filters on state, region, status
- [ ] Asset capacities, reporting cadence, load profile, formula profile, effective dates on the site record. **partial**
- [x] Directory filters on power source, acceptance stage and assigned person (staff only)
- [x] Data-quality filter: `GET /dashboard/overview?quality=good|fair|poor` (DECISIONS 067), with the proposed thresholds

## 4. Daily reporting and approval (PRD 6, 9)

- [x] Draft, submit, approve or return; the approver is never the author (service rule and database check)
- [x] Approved reports are immutable (triggers); a correction is a linked revision with a reason, and the original stays visible to the customer until the correction is approved
- [x] Edits quote a version; a concurrent edit is a visible conflict
- [x] Interval validation: whole minutes, inside the reporting day (Africa/Lagos), no future, no served/outage overlap, a source for served time
- [x] Observed versus declared intervals; only observed counts
- [x] the customer sees a published view of approved reports only (no notes, authors, review comments)
- [x] Explanation required for late submissions (a correction already requires its reason) (DECISIONS 049)
- [~] Events that cross midnight: an outage still going at the end of a day is assumed to continue into the next until it reports otherwise, shown as assumed outage (DECISIONS 062; switch `MIDNIGHT_CARRY_OVER`). Automatic splitting of one entry into two days' reports is not built, since it writes into another day's report; the reporter still splits by hand
- [x] CSV site import: dry run, row-by-row errors, duplicate detection on the tenant id, all-or-nothing commit, safe to repeat (`POST /sites/import`, DECISIONS 059, 103). XLSX and importing reports or users not built; XLSX **needs a new dependency**
- [x] Source hours on the daily summary (`source_minutes`, in the API and the CSV export)
- [x] Planned maintenance on the daily summary (`excluded_maintenance_minutes`); open issues are on the incident register
- [x] Fuel the manual way: per-site agreed litres per hour and tank size, engineers record deliveries and tank readings, the level is estimated from reported generator hours and labelled an estimate (DECISIONS 050)
- [ ] Load and generator-asset inputs beyond runtime hours (section 6 tables)
- [x] Closing and reopening a month: administrators only, after a grace period, reopening needs a reason, closing stores the month's run (`/periods`, DECISIONS 064). The rule is the recommended one and awaits confirmation
- [ ] Provisional view of unapproved entries (only if the customer and Coloplus jointly enable it). **needs input**

## 5. Calculations (PRD 7, 8)

- [x] Daily metrics: eligible minutes, served, outage, unknown, coverage, reported availability, confirmed served share. Missing data is unknown, never available, never zero
- [x] Portfolio availability pooled by eligible minutes, not an average of percentages
- [x] "How calculated" payload: formula and version, input report and revision, window, time zone, warnings, plain-language explanation
- [x] Calculation runs stored with formula version and a fingerprint of the reports behind them; comparison with today (`/calculation-runs`, DECISIONS 061). Month-end automation and queued/failed run states not built (runs are computed in the request)
- [ ] Formula versions, parameter sets, draft, test, independent approval, effective-dated activation (AT07)
- [ ] Source runtime; estimated energy; modelled fuel use; fuel balance and variance; battery autonomy (AT02, AT08). Each labelled as an estimate
- [x] Weekly and monthly aggregation: `GET /dashboard/trend?grain=week|month`, pooled by eligible minutes (DECISIONS 055)
- [x] Planned-maintenance exclusions, with notice, a cap and a second person's approval (DECISIONS 062). Awaits confirmation of the rules and whether the customer must agree
- [~] SLA status (met, at risk, missed) beside the confirmed-only reading, target 99.5% by default (`SLA_TARGET_PERCENT`, DECISIONS 063, 068). The target and the treatment of assumed time await confirmation

## 6. Portfolio and site screens, as API (PRD 5)

- [x] Portfolio overview for a day: active, pending and suspended counts, sites reported, not reported, awaiting update, outage reported, pooled availability with coverage, per-site condition (available, outage reported, awaiting update) **FR**
- [x] An overdue or missing entry shows "Awaiting update", never as current. Under the owner's default-available rule its time counts as available and is not labelled as anything else for a customer (AT03, DECISIONS 051, 085)
- [x] Site detail in one call (`GET /sites/:id/overview`): profile, condition, last days with visible gaps, open incidents, disputes, acceptance
- [x] Period dashboards: `GET /dashboard/overview?from&to&region` pools the days by eligible minutes, `GET /dashboard/trend` gives one point per day with gaps as null (DECISIONS 043)
- [x] Stale count on the dashboard (`sites_awaiting_update`, `sites_not_reported`)
- [x] Data-quality indicator on the dashboard (reported days, late reports, corrections, unconfirmed share; level good/fair/poor with proposed thresholds, DECISIONS 052)
- [~] Data-quality thresholds are built as proposals (DECISIONS 052); the customer still has to agree them
- [x] Click-through: `GET /dashboard/outages` lists the outage intervals behind the figures, traced to their reports (DECISIONS 055)

## 7. Incidents and actions (PRD 10)

- [x] Report, acknowledge, assign, in progress, restored, verified, closed, with an update history **FR**
- [x] Restoration needs an observed time; a target never counts. Verification needs a new observation from a different person than the one who recorded restoration. Closing needs a root cause. Closed is frozen
- [x] Faults with no outage kept apart from interruptions
- [x] Every incident has an owner (to work it), next action and a next-update time
- [x] Publication to the customer does not wait for the daily report; the customer sees published facts and customer updates only **FR**
- [x] Critical notice emailed to the customer users on the site at publication; overdue-update email to the owner and supervisors, once per missed promise
- [x] Link an incident to the outage intervals of daily reports without duplicating downtime: `GET /incidents/:id/outages` (DECISIONS 055)
- [~] Midnight: carry-over built (DECISIONS 062); automatic split into the neighbouring day not built
- [x] Evidence attachments on incidents (DECISIONS 047)
- [x] Support tickets: The customer raises a request about a site, Coloplus works it (open, in progress, resolved), comments with internal notes, reopen, retry-safe creation, link to the incident opened for it (DECISIONS 046)
- [x] Ticket attachments (DECISIONS 047)
- [x] Planned maintenance is a record with its request, approver and note (`/maintenance`, DECISIONS 062)
- [x] Reporter can request a correction to when a fault started or was restored, with the original kept and a second person deciding it (decision 042). Request/list/get built and permission-gated; approve/reject built but no supervisor UI yet

## 8. Disputes (PRD 9)

- [x] A customer raises a dispute about a site, a period, a published report or one interval, with a category and metric
- [x] Open, under review, awaiting evidence, agreed correction, resolved, closed
- [x] Coloplus's resolution and the customer's acknowledgement are separate acts; withdrawal is not an agreement
- [x] An upheld dispute needs a real, later approved revision of that day (AT09)
- [x] Both parties' comments kept; internal Coloplus notes and staff ids never reach the customer or their emails
- [x] Reports show `open_disputes`, so a disputed figure says so
- [x] Evidence attachments on disputes (DECISIONS 047)
- [x] Dispute state carried into exports (open and total disputes per site-day, corrections do not hide them)
- [x] A customer disputes or asks from the registry: one finished day or one outage, with the site, day and outage filled in, one open dispute per outage, today not disputable, a report called missing only once two days late, and a link back from the dispute or ticket to the day (DECISIONS 082)
- [~] Overdue-dispute alerts: Coloplus gets 72 hours (`DISPUTE_RESPONSE_HOURS`) once a dispute waits on it; one alert per wait (DECISIONS 067). The time is a proposal

## 9. Commissioning and acceptance (PRD 9)

- [x] Stages: requested, built, ready for inspection, inspected, accepted, rejected, on hold (with a reason, resuming to where it was)
- [x] Coloplus submits the dossier; the customer records its own review; nothing else counts as acceptance, and inspection comes before acceptance (AT10)
- [x] Reasons, responsible party (whose move), next action, due date; each side emailed when the other acts
- [x] Age since ready for inspection, reported apart from operational performance
- [x] Commissioning backlog (`GET /acceptances`), longest-waiting first
- [x] Acceptance-overdue alert, once per missed due time; a hold stops the clock
- [ ] KPI inclusion rule. **needs input**: built as a proposed default (The customer's acceptance activates a pending site; pending sites stay out of the KPIs). Confirm with the customer
- [x] Documents attached to the acceptance dossier (DECISIONS 047)
- [~] Every acceptance step has a deadline (a default per stage when none is set) and an acceptance overdue for 7 days also goes to the administrators once (DECISIONS 067). The days are proposals

## 10. Alerts and email (PRD 10)

- [x] Email outbox: written with the change, sent by a job; retried 1m, 5m, 30m, 2h; failures visible to administrators and retryable; never sent twice
- [x] Resend adapter (plain HTTP, paced); log-only mailer for development
- [ ] Verified sending domain and live Resend key. **needs input** (domain)
- [x] In-app alert centre with acknowledgement: `GET /alerts`, `POST /alerts/:id/acknowledge`, `POST /alerts/acknowledge-all` (DECISIONS 056)
- [x] ~~Overdue-report alert~~ removed (DECISIONS 081): the registry closes the day's report at midnight by itself (DECISIONS 083), so there is no late report to chase or email about
- [x] Weekly digest email with a per-user opt-out (DECISIONS 060), reworked for the registry (081): outages with cause and incident reference, reports waiting for approval (staff), no assumed-time or unreported-days wording in either copy (085), customer copy limited to the component. Daily digests, repeat reminders and approved recipient lists not built
- [x] Low-fuel alert by email (once per episode, to those who record fuel; DECISIONS 052)
- [~] Report anomaly alerts: generator hours at a site with no generator, more generator hours than the service window, an outage with no incident opened. Emailed once per report to the people who review it, as "worth a look" (DECISIONS 066). The rules are proposals; no statistical or per-site baselines
- [x] Bounce handling: Resend webhook `POST /webhooks/resend` (signature-checked), a bounced or spam-reported email is marked not delivered in the admin list (DECISIONS 057). Needs the webhook created in Resend and `RESEND_WEBHOOK_SECRET` set

## 11. Evidence and files (PRD 6)

- [x] Private R2 bucket, presigned upload, permission-checked short-lived download (2 minutes), SHA-256 checksum, scoped to the site, internal files hidden from the customer, every download audited; `api check-storage` proves the bucket works. Tested against the live bucket on 2 November: upload with the signed link, checksum enforced, signed download and delete all passed
- [x] Abandoned-upload cleanup, off by default (`ATTACHMENT_GC_ENABLED`), reports what it would delete
- [x] No virus scanner, by decision: only an allow-list of file types is accepted (photos, PDF, text, CSV, Word, Excel), the name's extension must match the type, and files are always downloaded, never displayed (DECISIONS 047)
- [x] Evidence on daily reports (`owner_type=report`): Coloplus-only whatever is asked, never visible to the customer, closed once the report is approved (DECISIONS 066)

## 12. Reports and exports (PRD 10)

- [x] Daily site summaries, incident register, weekly exception report, monthly performance pack and commissioning backlog (CSV; DECISIONS 056)
- [x] Maintenance log: every window with who asked, who decided and why (`GET /maintenance`)
- [x] CSV export of daily summaries; gaps stay blank rows
- [x] CSV export of the incident register (`/exports/incidents.csv`); the customer gets published incidents only, duration stays blank until restoration is recorded (DECISIONS 044)
- [ ] XLSX export; printable or PDF. Deferred by decision: CSV is enough until a customer asks. **new dependency** (XLSX, PDF)
- [x] Every export carries site ids, period, time zone, units, basis, coverage, review state, formula and report versions, generation time, assumptions, and dispute state (CSV daily summaries, DECISIONS 037)
- [x] Issued reports are never overwritten: every export is entered in an immutable register with its SHA-256, and the exact file is kept when storage is on (`GET /exports/issued`; DECISIONS 058). Approved daily reports were already immutable, with linked revisions
- [ ] Asynchronous generation with visible progress: not needed while exports take well under a second; revisit if a pack grows large
- [x] Each of the five report cards also offers an on-screen PDF preview (charts and computed figures, not a raw table), on its own route, for staff and the customer alike (DECISIONS 095, 096)
- [x] A sixth, staff-only "Operations health" preview covers late/backdated registry entries, voids, silent gaps, power mode mix, the approvals queue and fuel delivery frequency; no CSV export behind it (DECISIONS 097). Restore-time stats, root cause, fuel days remaining, raw-vs-adjusted availability, downtime by region/state, days per commissioning stage and a repeat-short-outage flag were added to the five existing previews instead
- [ ] Approval turnaround time (request to decision, across every approval kind) -- the four approval kinds have no shared timestamp shape to measure it from today (open item named in DECISIONS 097)
- [ ] A full historical low-fuel-episode replay -- today's fuel content in the new preview is delivery frequency only, not a re-run of the estimate over a past window (open item named in DECISIONS 097)

## 13. Audit (PRD 11)

- [x] Authentication, approvals, corrections, publications, disputes, user changes recorded; append-only
- [x] Audit search (`GET /audit`): by actor, action, entity, time; needs `audit.read`; site-scoped readers see only their sites
- [x] Audit of exports (`export.daily_summaries`, `export.incident_register`, in a transaction)
- [~] Retention: emails are anonymised after 90 days (on by default, DECISIONS 068); reports and the audit log are kept; deleting evidence and a 24-month archive are not built (DECISIONS 065). The period needs agreeing

## 14. Non-functional targets (PRD 11) and AT11

- [x] Dashboard p95 under 3 s at 1,000 sites and 50 concurrent users: measured on a laptop, in-process (no network), 30 days of reports per site. One person: 30-day overview 0.3 s. 50 requests at the same instant: worst p95 0.52 s coalesced, 0.12 s with the 10 s cache (it was 3.8 s before; DECISIONS 048). Re-run on the live server (0.75 CPU) with `go test -tags perf` against a scratch database before relying on it
- [x] Approved entry reflected on the dashboard within 60 s: figures are computed on read, plus at most `DASHBOARD_CACHE_TTL` (10 s) of reuse; stored runs are snapshots and sit outside the live path, so nothing waits on them
- [ ] Backup restore exercise (RPO 24 h, RTO 8 h). Script written (`deploy/restore-test.sh`); needs one run on the server and its time recorded here
- [ ] Notification-failure test, access-control test at scale

## 15. Acceptance tests

| ID | What it proves | Status |
|---|---|---|
| AT01 | The customer cannot reach another customer's site, attachment, report or API response | Sites, reports, incidents, disputes, tickets, attachments, exports: tested |
| AT02 | A known input gives the expected energy estimate with its inputs and formula version | Not started (no energy model) |
| AT03 | An overdue or missing entry shows stale ("Awaiting update"); unreported time counts as available and a customer is never shown it as assumed (owner's default-available rule, DECISIONS 051, 085) | Done, tested. Changed from the PRD wording; the customer should agree to it |
| AT04 | Overlapping, duplicate, cross-midnight intervals give correct unions and allocations | Unions, overlap rejection and coverage: done. Cross-midnight splitting: not built |
| AT05 | Re-submitting an import or draft creates no duplicate; concurrent edits conflict | Concurrent edits: done, tested. Site import: done, tested (reports are not imported, by design) |
| AT06 | Reporter cannot self-approve; a correction keeps the original and makes a new revision | Done, tested |
| AT07 | Formula activation needs approval; old results reproduce exactly | Not started |
| AT08 | Fuel movements reconcile; missing values block a false variance | Not started |
| AT09 | The customer can raise and track a dispute; exports keep provenance and dispute state | Disputes: done, tested. Exports: CSV done with provenance and dispute state, tested; XLSX and PDF open |
| AT10 | Acceptance states stay separate from operational status | Done, tested. KPI rule is a default awaiting the customer's confirmation |
| AT11 | Load, access control, notification failure and backup restore meet the pilot targets | Not started |

## 16. Waiting on people, not code (PRD 13)

- [ ] What is monitored: power to a load, building supply, or telecom service
- [ ] Reporting cadence and stale thresholds per site or record type
- [ ] Contractual availability: windows, acceptance inclusion, maintenance exclusions, unknown time, aggregation
- [ ] Initial formulas and parameters (load profiles, fuel curves) validated by the Coloplus technical owner
- [ ] Evidence required per entry type; whether incidents are visible to the customer before approval; approval turnaround
- [ ] Hosting, identity provider, alert channels, retention, support and recovery targets
- [ ] the customer nominates its operational reviewer
- [ ] A reference dataset with hand-calculated expected results (PRD 12, before build)
- [ ] The Resend sending domain verified; the front-end base URL
- [ ] Whether root cause is shared with the customer (DECISIONS 032)

## 17. Front end (separate engineer)

- [ ] React app and its `CLAUDE.md` in `frontend/`
- Sign-in screens: login answers `mfa_required` (ask for the authenticator or a recovery code in the same `totp_code` field) or `ok` with `mfa_setup_required` (send them to setup: `/auth/mfa/setup`, show the QR, `/auth/mfa/enable`, then show the ten `recovery_codes` once with a "I have saved these" step)
- Routes the emailed links assume: `/accept-invite`, `/reset-password`, `/incidents/:id`, `/disputes/:id`, `/sites/:id`, `/sites/:id/acceptance`

## Uptime registry (DECISIONS 076 to 079)
- [x] Live record of every site: UP or DOWN, generator, grid; values hold across midnight until changed; up is up (no assumed label for anyone, DECISIONS 085)
- [x] A DOWN needs a reason (component, then fault, with a description where asked), opens the incident automatically and emails the people chosen for the site; an UP records restoration
- [x] Entries are append-only; a mistake is voided with a reason; entries older than the backdating window wait for a supervisor, never their author
- [x] Board for every role (customer: status, component, today live; generator, grid, fuel and power with `registry.detail`, decision 087; never notes or who entered what); day-by-day view with hourly cells; outages by day or period
- [x] Downtime minutes, outages, MTTR and availability worked out from the entries
- [x] Fuel use from the generator's running minutes (not the site status), per-site low-fuel threshold, alert once per episode
- [x] Diesel Manager role: every site, records diesel and tank readings, voids a mistaken entry, sets the litres per hour, tank size and low-diesel threshold through its own narrow route (decision 100)
- [x] Alert recipients per site and per alert type: supervisors, supervisors and reporters, or chosen people
- [x] ~~Hourly voltage inside a per-site range~~ removed; the kW readings below are the only power figure (decision 104)
- [x] A site goes live only with its five kW ranges set and a first reading made; the job `power-readings` reads every active site with its ranges (decisions 099, 101)
- [x] The reading interval is a system setting: 15 minutes (default), an hour or a day (decision 102)
- [x] kW readings from five fixed periods, with amps (kW x 1000 / 48) and kWh (kW x minutes up / 60) worked out and a day's total summed from the readings (decision 101); site owner sets only the kW ranges
- [x] Spreadsheet reporting from the kW readings, now that the spreadsheet is in hand (decision 107): `GET /sites/:id/power/breakdown` groups the readings into 15m/1h/1d/1w/1mo with the current beside the energy on every line and the total, on the site panel's Power tab beside the day view; `GET /exports/power-breakdown.csv` is the same report as CSV, modeled on the template's shape (dates, kWh, max current, a total row) but not its Airtel-specific columns or header style (071, 103)
- [x] A site opens as a full report page for every role (decision 108): site dropdown, day/week/month, the day from 00:00 to 24:00 as UP and DOWN stretches, power and current every 15 minutes/hour/day, outages and CSVs; an UP site reads by today, never "up since"; readings during an outage entered later no longer count toward the power figures
- [x] Old voltage input, job, table, range fields, Volts strip, voltage chart and callout removed (decision 104, migration 00047)
- [x] Daily reports close themselves from the registry at 00:10 (decisions 077, 083): approved by the system, time with no entry counts as up, carried-over days say so, a late entry gives a visible new revision; hand entry refused from a site's registry start date and unchanged before it
- [x] A range summary for the Past reports view (decision 084): `GET /registry/summary` adds finished days up across sites (series, totals, most-downtime sites), staff from the registry and a customer only from approved days, a day with no site is a gap; `region` on the outage list, `source` on the report list, 92 days a call on a site's registry
- [x] One approvals inbox across reports, corrections, late registry entries, restorations and maintenance
- [x] Administrator keeps the list of downtime reasons
- [x] Front end: consolidation of the sidebars (Approvals, Performance, Customer requests, Sites, Settings) and the outage card on the site panel (now the Outage tab of the site page, decision 108)
- [x] Multi-site picker on Past reports: tick one, several (up to 50) or none; two or more are added up together (figures, charts, top sites, CSV), one is the single-site view. `site_ids` on `/registry/summary` and the daily-summaries export; the same scope checks apply (a site outside the person's scope refuses the whole question)
- [x] Pending confirmation status (DECISIONS 088): a sign of an outage is recorded without opening an incident or counting downtime; confirmed later with the real cause (DOWN from the time first marked) or cleared with UP. **Not built:** an alert or job for one left waiting; only an on-screen highlight after 30 minutes
- [x] Everyone sees the same registry (decision 087): generator, grid, power and fuel by the permission `registry.detail` (every role holds it by default), the fault visible to all; notes, who made an entry and drafts stay Coloplus's
- [x] Past reports accuracy (decision 087): today is a live partial day in the summary and the day view; MTTR is the mean whole duration of restored outages, an open outage is counted but not restored (`restored_outages`, `open_outages`); a day before a site joined the registry comes from its approved report or is empty
- [x] The administrator chooses who is told per site and kind: supervisors, supervisors and reporters, named people (customers included) or whole roles
- [x] Dynamic roles (decision 087): `GET /roles`, `PUT /roles/:id/permissions`, `PUT /roles/:id/mfa`, effective at once, audited, with the administrator's user, role and all-site rights and the customer-view marker locked; a limited creator is assigned the site they create
- [x] Roles made, renamed and deleted by the administrator (DECISIONS 091): `POST /roles`, `PATCH /roles/:id`, `DELETE /roles/:id`, with `role_name` on users and a role dropdown from the live list; the four NOC roles from the CEO's table (NOC Manager, NOC Operators, Field Service Engineers, Head, Ops) set up by migration 00039. To confirm with the CEO: month-end sign-off, and late entries by operators (see 090).
- [x] The NOC Manager runs people and sites (DECISIONS 092): migration 00040 gives the `supervisor` role users.manage, sites.manage and sites.configure; `CanManageRole` stops anyone without roles.manage from making, changing or resetting an administrator; `GET /roles` answers them with the roles they may hand out. Hand-over wipe: `deploy/wipe-data.sh`.
- [x] Check-ins and tracking (DECISIONS 106): `POST /sites/:id/registry/check-in` attests a site was up from where it was last tracked until now (any length, chains across midnight, 48 hours at most), with downtime inside it as past outages in the same transaction; verified vs unverified time on each day and the board; staff-only reporting compliance (`GET /registry/compliance`: actual, late and missed updates in slots of the longest acceptable gap, `REGISTRY_CHECKIN_GAP_HOURS`); the customer is sent none of it. Not built: an overdue-update alert, a per-site gap, planned maintenance taken out of the eligible time, the screens
- [x] Add a past outage (DECISIONS 093): `POST /sites/:id/registry/past-outage` writes a DOWN and an UP checked as a pair (fits before a later outage), one approval for both when late, voided together, incident opened and restored with no live alert; a DOWN is now only refused for the pending confirmation right after it, with a message that points to the past outage.
- [x] Change power mode (decision 089): one action in place of the generator and grid switches; the choices are the site's installed power sources that the registry understands (grid, generator, battery), the mode is read from the two tracks (nothing new stored), and one request writes the entries that differ at one time through the normal entry rules. Solar and building supply stay site facts until taught
- [x] Report as drawn by the system (DECISIONS 094): hour-by-day grid for all sites together (up to 31 days), "Uptime for each day" bar, hourly uptime CSV (`/exports/hourly-uptime.csv`), print or save as PDF.
- [x] PDF analytics previews for every report (DECISIONS 095): Past reports gains chart-and-callout summaries (cause of downtime, sites with the most downtime) above the existing heat grid; each of the Exports tab's five report cards gains a "Preview & download PDF" analytics view before the same print-to-PDF button. Two new unaudited JSON preview endpoints, `/exports/monthly-performance/preview` and `/exports/weekly-exceptions/preview`, back the two report kinds with no existing JSON shape.
- [x] The five PDF previews move to their own route and drop their detail tables (DECISIONS 096): `/exports/print/:kind` (`ExportPrintView.tsx`) is a page of its own outside every portal layout, so printing it carries no sidebar, topbar or hub tab bar; each panel's "Detail" row table is replaced with analytics only, with a second chart added to the two that had just one. The same five "Preview & download PDF" buttons are now also on the customer-facing Reports tab, which previously offered only CSV downloads for these reports.
- [x] The pasted analytics heuristics round (DECISIONS 097): a sixth, staff-only "Operations health" preview (`/exports/operations-health/preview`, no CSV sibling, 403 for the customer role) covers late/backdated entries, voids by user, silent gaps, power mode mix, the approvals queue's health and fuel delivery frequency -- the last two read through `ApprovalService.Inbox` and `FuelRepository.ListLive` as-is, the registry figures through one new port method (`RegistryRepository.AllEvents`) and two new pure domain functions (`PowerModeMinutes`, `LongestGapHours`, both unit-tested). Voids-by-user and approval-decision counts are filled in only for a caller who also holds `audit.read`. The five existing previews gained restore-time stats/by-category/by-operator, root cause, incident ageing and lifecycle timing; raw-vs-adjusted availability and downtime by region/state; fuel days remaining; days per commissioning stage; and a repeat-short-outage flag -- all computed client-side from data the existing hooks already fetch, with no new backend fields beyond `power_mode_minutes` (monthly performance) and `short_outages` (weekly exceptions). **Not built, named as open items:** approval turnaround time across every approval kind, and a full historical low-fuel-episode replay (fuel content here is delivery frequency only).
