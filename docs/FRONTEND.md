# What the front end still has to build

For the front-end engineer. The backend is ahead of the app: everything below exists, is tested and is in `docs/api/swagger.json` (the contract; regenerate with `make openapi`). This file says what to build against it, what changed under screens that already exist, and the rules that must show on screen. Your own standing rules are in `frontend/CLAUDE.md`; where this file says "show X", the trust rules in §11 to §13 of that file apply.

Reasons for each change are in `docs/DECISIONS.md` (numbers in brackets). Tick items off here as you finish them.

## Uptime Registry (read this first, DECISIONS 076 to 079)
The registry is the product's most important screen and the page every role lands on. The backend is complete; `docs/api/swagger.json` is the contract and the published spec page says how it must look. Built so far in the app: the registry page, board, site panel, status forms, outages, site settings and alert recipients (phase 1), then alignment with the final contract and the reports flow (phase 2). Still to do, in this order:
- [ ] **Approvals inbox** at `/approvals`: `GET /approvals[?kind&site_id]` lists daily reports, report corrections, late registry entries, restorations and maintenance requests; each kind is decided through its own endpoint (see ApprovalItemDTO in swagger). Replaces the separate reports-to-review and maintenance approval entries.
- [ ] **Outage card on the site panel** for supervisors: the incident a DOWN opened, with assign, plan, customer updates, publish, restoration and close, using the existing incident endpoints and components.
- [ ] **Consolidated sidebars** (spec section 2): Reporter: Registry, Reports. Supervisor: Registry, Approvals, Customer requests, Performance. Administrator: Registry, Approvals, Customer requests, Performance, Sites, Users, Audit log, Settings. Auditor: Registry, Performance, Audit log. Customer: Registry, Performance, Requests. Customer requests is Disputes and Tickets as two tabs with their workflows untouched; Performance holds the old overviews, reports and exports; Sites merges the site directory, import and assignments; Settings holds periods, email log and the downtime reasons list (`GET /downtime-reasons/all`, `POST`, `PATCH /:code`).
- [x] **Customer requests from the registry (DECISIONS 082), built, to brush up.** A customer's day card on a site's registry offers Dispute this day (or Report this day as missing, or says when it can be disputed) and Ask about this day, and lists the day's outages each with Dispute and Ask. The outage list has a "Your requests" column with the same two buttons. The forms (`RaiseDisputeModal`, `CreateTicketModal`) take a `target` (site, day, report id, outage) and show it as an "About" box instead of asking for it; after raising, the customer lands on the dispute (`/disputes?dispute=<id>`) or the ticket. A day or outage that already has an open dispute shows its reference and status in place of the button. Disputes and tickets show an "About" box with a link back to the day (`/registry/<siteId>?day=YYYY-MM-DD`, which opens the site panel on that day and outlines it); staff see the same box. Backend: `POST /sites/:id/disputes` takes `about_incident_id`; `POST /sites/:id/tickets` takes `about_date` and `about_incident_id`; both answer `about_outage` `{ incident_id, ref, started_at, restored_at }` (and tickets `about_date`). Rules live in `utils/requestTarget.ts` and the backend enforces the same. The customer's registry board and outage list now carry `incident_ref` ("INC-000123") and no incident title (the title names the fault, which a customer is not shown); staff still get `incident` with its title.
- [ ] **Registry panels for the other contexts:** Maintenance and Requests tabs on the site panel; Awaiting acceptance below the board.

## 0. Do these first: they change screens that already exist

These are not new features. The backend now answers differently, and today's screens will show wrong or incomplete numbers without them.

- [ ] **Optional: "Sign everybody out" button** for administrators (`POST /auth/logout-all`, answer `{ accounts }`). The caller is signed out too, so send them to the sign-in page afterwards. Same effect as `api logout-all` on the server (072).
- [x] **No customer name anywhere (DECISIONS 071).** There is one customer role, `customer`; the site field is `customer_site_code`; the party value is `customer`; the dispute count is `with_customer`. Done in the app.
- [x] **Show names, never ids.** Wherever a screen shows who did something or which site or record it is about, show the name the API now sends beside the id and fall back to the id only when the name is missing. New fields, all optional: `site_name`; `requested_by_name`, `decided_by_name` (maintenance); `closed_by_name`, `reopened_by_name` (periods); `created_by_name` (calculation runs); `issued_by_name` (issued exports); `requested_by_name`, `reviewed_by_name` (incident corrections); `raised_by_name`, `owner_name`, `resolved_by_name`, `assignee_name`, `author_name` (disputes, tickets and their events); `reporter_name`, `restored_by_name`, `verified_by_name`, `author_name` (incidents and updates); `author_name`, `reviewer_name` (reports); `recorded_by_name` (fuel); `uploaded_by_name` (attachments). The audit log events carry `actor_name` and `entity_name` (a record's label, such as "INC-000012 · title", the site and day for a report, or "September 2026" for a period), and their `metadata` gains `site_name` beside `site_id`. Also: `site_name` on published incidents and published reports (The customer too), fuel status, attachments and issued exports (`site_id` and `site_name` beside `params`); record labels `report_label` and `resolution_report_label` (disputes), `incident_label` (incident corrections, incident outages), `supersedes_label` (reports); each user in `GET /users` carries `sites: [{ id, name }]` beside `site_ids`; and audit `metadata` gains `run_label`, `supersedes_label` and `acceptance_label` beside `run_id`, `supersedes_id` and `acceptance_id`. A name is present only where the id is, so what is hidden from the customer stays hidden. This means the Audit log "Entity" row, the Maintenance "Requested" and "Decision" columns, the Periods "Closed" and "Reopened" columns, Calculation runs "Created by" and Issued exports can drop the ids. You no longer need to load the users list or the sites list just to name people and sites. Places that today look a name up and fall back to the id (`Approvals.tsx`, `Overview.tsx`, `SupervisorOverview.tsx`, `AuditorOverview.tsx`, `Maintenance.tsx`, `Corrections` cards, `utils/auditDisplay.ts`) should read the API's name first, and the audit detail panel should show `entityName` and `actorName`, with the id only as small print. (070) — done across every screen that showed a raw id or a client-joined name (the files named above, plus `Periods.tsx`, `CalculationRuns.tsx`, `IssuedExports.tsx`, `FuelPanel.tsx`, `AttachmentList.tsx`, `SupervisorIncidents.tsx`, `ReporterIncidents.tsx`, the customer/supervisor Disputes and Tickets pages, `TicketDetailPanel.tsx`, customer `Incidents.tsx`/`Acceptance.tsx`); a shared `nameOrId()` helper (`utils/names.ts`) replaced the per-page lookups, and the now-redundant `useAdminSites()`/`useManagedUsers()` calls were dropped wherever they existed only to resolve a name. The fields that briefly had no UI consumer now do: `SupervisorTickets.tsx`/`TicketDetailPanel.tsx` show "Raised by"/"Assigned to"/"Resolved by" and a per-comment author (the panel's copy is gated on `isStaff`, since it's shared with the the customer ticket view); `SupervisorDisputes.tsx` shows the same three facts plus per-comment author (owner is read-only — it's set server-side on the first "Start review," not manually assignable); both incident timelines (`SupervisorIncidents.tsx`, `ReporterIncidents.tsx`) show each update's author, and incident owner is now also shown in both pages' list rows and detail headers, not just the one assign-box line. None of this reaches the customer portal — `customer/Disputes.tsx` and `customer/SupportTickets.tsx` are untouched, since the backend never sends these fields to the customer by design.
- [x] **Outage reason on the daily report.** A report with an outage cannot be submitted without `outage_reason` (text). It goes on the create body (`POST /sites/:id/daily-reports`) and on the save body (`PUT /daily-reports/:id`). A day with an outage also needs `generator_hours`. The 400 says which is missing. (051)
- [x] **Late reports.** If a report is submitted after its site would already show "Awaiting update", `POST /daily-reports/:id/submit` answers 400 and asks for a reason. Send it as `{ "late_reason": "..." }`. Show the reason on the report afterwards (`late_reason`). Corrections never need one. (049)
- [x] **Assumed time must look assumed.** A site is available by default now. Every summary carries `assumed_available_minutes`; reported availability includes it, the confirmed share does not. Wherever you show an availability figure, show the confirmed share and the assumed hours beside it, and never present assumed time as confirmed. Also show `days_without_report` (per site row) and `site_days_without_report` (portfolio) next to every figure. A site can be set to the strict reading (`unreported_time: "unknown"`); then its availability is `null`, which you already show as `—`. (051)
- [x] **Two new minutes in every summary** (`SummaryDTO`): `excluded_maintenance_minutes` (planned maintenance, already taken out of `eligible_minutes`) and `assumed_outage_minutes` (an outage assumed to continue past midnight; it lowers reported availability, is not confirmed, and is not part of coverage). Show both whenever they are above zero, labelled as planned maintenance and as assumed outage. (062)
- [x] **Formula version is now "3".** If the "How calculated" panel hard-codes a version or an explanation, read them from the response (`calculation.version`, `calculation.explanation`) instead.
- [x] **Data quality** on every dashboard row and for the portfolio: `data_quality` = `{ level: good|fair|poor, days, reported_days, completeness_pct, late_reports, corrections, unconfirmed_share_pct }`. Show the level with the numbers beside it so it can be explained. (052)
- [x] **Responsible team** (`responsible_team`) is on every site and dashboard row: show it to everyone, including the customer. Never show who is working an incident to the customer. (044)
- [ ] **Send only the fields the contract declares.** The API now refuses a request body with a field it does not declare, or with control characters in any text, answering 400 with "the field ... is not accepted here" (decision 075). Every field the app sends today was checked and is known; a new form field must be added to the backend DTO first. Tabs and line breaks in notes are fine.
- [x] **Customer sees no internal fields.** `outage_reason`, who asked for or decided maintenance, fuel, internal notes and staff ids are Coloplus-only. The API already leaves them out for the customer; do not build UI that expects them in the customer portal. (Fuel was leaking into the customer portal — `Overview.tsx`'s fuel widget/column and `SiteAttentionBanner`'s low/empty-fuel wording — removed.)

## 1. New screens and features

- [x] **Coloplus's side of disputes, tickets and acceptance (supervisors).** The supervisor role holds `disputes.manage`, `tickets.manage` and `acceptance.manage`. Disputes (`pages/ops/SupervisorDisputes.tsx`) and tickets (`pages/ops/SupervisorTickets.tsx`) are now built: list + detail, the transitions `under_review`, `awaiting_evidence`, `agreed_correction` (with `resolution_report_id`), `resolved` (with `outcome`), `in_progress`, internal comments, and linking a ticket to an incident. Acceptance was already built, embedded in `pages/ops/SupervisorSites.tsx`'s site detail panel (`POST /sites/:id/acceptance`, then `built`, `ready_for_inspection`, hold and resume) — `docs/SESSION_RUNBOOK.md`'s "no Coloplus-side screens" note was stale on that point.

### Site form and site list
- [x] New site fields on create/edit (`PUT /sites/:id`): `responsible_team`, `unreported_time` (`available` default, or `unknown`), `consumption_lph` (litres per generator hour), `tank_capacity_litres`. The owner will set the fuel rate and tank size here per site.
- [x] **Import sites from CSV** (`POST /sites/import`). The API is JSON only, so read the chosen file in the browser and send `{ "csv": "<file text>", "dry_run": true }`. Always offer the dry run first: the response lists every row (`line`, `customer_site_code`, `action` = create | update | unchanged | error, `problems[]`) and counts. If `rejected` is above zero nothing was written; show the problems by line and let them fix the file. Then send again with `dry_run: false`. Allowed columns are in the endpoint description (`customer_site_code` is required; on an existing site a blank cell leaves the value alone). At most 1,000 rows and about 800 KB. Administrators (site management) only. (059)

### Fuel (Coloplus staff only; `fuel.read` / `fuel.record`)
- [x] **Customers hold no fuel right (074).** `GET /sites/:id/fuel` answers a customer 403 and dashboard rows carry no `fuel` for them. Nothing to change: the customer portal already hides fuel. Do not add it back.
- [x] Fuel panel on the site screen: `GET /sites/:id/fuel` gives `estimate` and the latest `entries`. The level is always an **estimate**, never a meter reading: label it so, show `explanation`, and show `provisional` / `unreported_days` ("N days since the last entry have no approved report, so the real level may be lower"). Never show a level when `available` is false; show `reason` instead (usually: no agreed rate).
- [x] Record a delivery or a tank reading: `POST /sites/:id/fuel` `{ kind: "delivery" | "reading", litres, occurred_at, note?, client_key }`. Send a fresh `client_key` per form open so a retried tap does not record twice. A reading answers with `variance`; when `review_warning` is true show "differs from what we expected" with `estimated_before_litres` and `difference_litres`. It corrects nothing.
- [x] Void a mistaken entry: `POST /fuel/:id/void` `{ reason }` (confirm dialog). Entries are never edited.
- [x] On dashboard rows `fuel` is `{ litres, hours_remaining, low, empty, provisional }`; show a low or empty badge. Absent for people who may not see fuel. (050, 052) — `MySiteRowDTO` didn't carry `fuel` at all; added it (decision-free, additive DTO field, `backend/internal/services/dashboard.go`'s `MySites()` and `backend/internal/dto/reports.go`), then wired it into `MySiteCard.tsx` and `pages/ops/ReporterOverview.tsx`. `pages/ops/Sites.tsx`/`SupervisorSites.tsx`'s site list stays a lean directory (`AdminSite`, no live figures at all) by design, not a dashboard — fuel wasn't added there.

### Alert centre
- [x] Bell with an unread count: `GET /alerts?unread=true` returns `unread`. List, `POST /alerts/:id/acknowledge`, `POST /alerts/acknowledge-all`. Everyone has it; each person sees only their own. (056)
- [x] Report anomaly alerts arrive in the alert centre and by email as kind `report.anomaly` ("Worth a look"). Show them like any alert; do not turn them into badges on the report or imply a fault. (066)

### Weekly summary email setting
- [x] A toggle in the user's settings: `GET` / `PUT /digest/preference` `{ weekly: true|false }`. On by default; the email itself is switched on by the owner on the server. (060) The weekly email now lists registry outages with cause and incident reference, and no email is sent for an overdue daily report (081); nothing to change on screen.

### Tickets (The customer raise, Coloplus work them)
- [x] Raise from a site (`POST /sites/:id/tickets`: `category`, `subject`, `description`, `priority`, `contact_email?`, `client_key`), list (`GET /tickets`, filters in swagger), summary counts (`GET /tickets/summary`), detail with history (`GET /tickets/:id`), comment (`POST /tickets/:id/comments`, `internal: true` is Coloplus-only), transition (`POST /tickets/:id/transition`), link an incident (`POST /tickets/:id/incident`, Coloplus). The customer never sees internal notes, staff ids or a linked incident until it is published. The priority is the requester's wish, not an incident severity. (046)

### Evidence files (attachments)
- [x] Three steps, never through the API: `POST /attachments` `{ owner_type: ticket|incident|dispute|acceptance, owner_id, filename, content_type, size_bytes, sha256, shared? }` returns an `upload` target (`url`, `method`, `headers`); `PUT` the file to that URL with **exactly** those headers; then `POST /attachments/:id/complete`. Compute the SHA-256 in the browser (`crypto.subtle`) first. Accepted: JPEG, PNG, WebP, HEIC, PDF, plain text, CSV, Word, Excel; at most 25 per owner. List with `GET /attachments?owner_type&owner_id` (for acceptance `owner_id` is the site id). Download is `GET /attachments/:id/download`, which returns a link good for about two minutes: open it at once, do not store it. `internal` files are Coloplus-only. `owner_type: report` attaches evidence to a daily report (a meter photo); it is always internal, open to reporters while the report is a draft, rejected or submitted, and closed once approved (409). Customers cannot add or list it. (066) A `503` means file storage is off; show a plain message. `shared: true` lets the customer see a Coloplus file. (047) — `owner_type: report` wired into `DailyReportPanel.tsx` and `pages/ops/DailyReports.tsx`. `FileDropZone.tsx` now catches a 503 specifically and swaps itself for a sticky `AlertBanner` ("File storage is currently off"), instead of only a toast that fades.

### Dashboard
- [x] **Period, region and data quality:** `GET /dashboard/overview?from&to&region[&quality=good|fair|poor]` (or `?date=`), pooled by minutes. `quality` keeps only those site rows; the counts and portfolio still cover every site, so say so beside a filtered list. `regions` in the response fills the region filter. (043)
- [x] **Trend grain:** `GET /dashboard/trend?from&to&region&grain=day|week|month`. A bucket nobody reported is `null`, not zero. Each point carries `from`, `to` and `days` (a part bucket is plain), and `site_days` / `site_days_reported` to say how much rests on reports. (043)
- [x] **Drill-down:** `GET /dashboard/outages?from&to&region&site_id` lists the outage stretches behind the figures (at most 92 days), each with `report_id` and `report_revision`. `reason` is Coloplus-only. `GET /incidents/:id/outages` shows the outage reported during an incident and `total_minutes`. (055)
- [x] **Source hours:** `source_minutes` (`{ grid: 700, generator: 600 }`) on a summary. Sources can overlap, so do not make them add up to served time. (055)
- [x] **SLA badge:** when `sla` is present (it is absent until the owner sets a target) show `met` / `at_risk` / `missed` with `target_percent`, and always show `confirmed_meets_target` beside it: a site that meets the target only because nobody reported must look different. Do not infer a status yourself. (063)

### Planned maintenance
- [x] Request: `POST /sites/:id/maintenance` `{ starts_at, ends_at, reason }` (reporters, supervisors, administrators). The list response carries `rules` (`notice_hours`, `max_hours`, `monthly_cap_hours`): show them on the form and check them client-side as a courtesy; the API is the authority and its 400 names the broken rule. A window stays within one local day and cannot overlap another of the site (409). — `utils/maintenanceValidation.ts`'s `maintenanceRuleErrors()` now checks notice/max/same-day/overlap/monthly-cap against the site's other windows, not just the required-fields/end-after-start checks it had before.
- [x] Approvals queue: `GET /maintenance?status=requested`; `POST /maintenance/:id/approve|reject|cancel` `{ note }` (note required to reject and cancel). The person who asked can never approve their own (403): hide the button for them. Approval needs a confirm dialog because it changes the site's figures.
- [x] The customer can see windows (read only), but not who asked or decided. (062) — A new "Maintenance" tab in `SiteDetailPanel.tsx`.

### Closing months and stored runs (administrators / Coloplus staff)
- [x] Periods page: `GET /periods` lists closures (`locked` says whether it still holds). `POST /periods/:month/close` (`2026-10`) is allowed once five days after the month ends; the 400 says from when. `POST /periods/:month/reopen` `{ reason }` (at least 10 characters). Both need confirm dialogs (reopen is `warning` tone). A closed month answers **409** on creating, correcting or approving a report for any of its days: show "this month is closed" and who can reopen it. (064)
- [x] Runs: `POST /calculation-runs` `{ month: "2026-10", region?, label? }`, `GET /calculation-runs`, `GET /calculation-runs/:id` (every site's frozen figures), `GET /calculation-runs/:id/compare` (only the sites that differ, each with `then` and `now`, plus `reports_changed`, `formula_changed`). A stored run never changes; the comparison is how a later correction becomes visible. Closing a month already stores one. (061)

### Reports and exports
- [x] Download buttons (CSV): `GET /exports/daily-summaries.csv?from&to[&site_id&region]`, `/exports/incidents.csv?from&to`, `/exports/monthly-performance.csv?month=2026-10`, `/exports/weekly-exceptions.csv?week_start=` (a Monday), `/exports/commissioning-backlog.csv`. Needs export access. Fetch with the auth header and save the blob; a plain link will not carry the token. Months in the future and ranges over 92 days are refused with a 400. (037, 056) — Built on `pages/customer/Reports.tsx`; `pages/ops/IssuedExports.tsx` (renamed "Exports" in the nav) now has the same generation cards for admin/supervisor, who hold `exports.create` too.
- [x] **Issued exports register:** every download is recorded. The response headers `X-Export-Id` and `X-Content-SHA256` identify it. `GET /exports/issued` lists them (`stored` says whether the exact file was kept), `GET /exports/issued/:id/download` returns a short-lived link to the exact file. Add an "Issued exports" page; a person sees their own, auditors see all. (058)
- [x] The CSVs now include `assumed_outage_minutes`, `excluded_maintenance_minutes`, and (monthly) `sla_*` columns. Nothing to build; just do not parse them by position.

### Auditor role
- [x] A read-only role (`auditor`): sees everything in scope, can export and read the audit log, can change nothing. Hide every write control when the permission is missing; do not hide by role name. (045)

### Acceptance and disputes
- [x] Every acceptance step now has a `due_at` (a default per stage when none is set); show it and mark an overdue one. (067)
- [x] Overdue acceptances also email administrators after 7 days (`acceptance.escalated`) and a dispute waiting on Coloplus for over 72 hours alerts its managers (`dispute.overdue`); both arrive in the alert centre. Show them as ordinary alerts. (067)

## 2. Rules to keep in mind

- Authorise by permission (`/auth/me` returns the list), never by role name. A person whose role requires two-step sign-in and has not finished it holds **no permissions**; route them to MFA setup.
- Out-of-scope ids come back as 404 on purpose. Treat 404 as "not yours or not there".
- Nothing may show an invented zero. `null` means "not reported" or "not applicable" and is shown as `—`.
- Approved reports are immutable; a change is a correction that needs a reason and a second person. A closed month blocks even that until reopened.
- Anything with an effect on figures or on someone else (approve, publish, reopen a month, approve maintenance, void fuel) needs a confirm dialog.
- Use a stable `client_key` per form open for fuel and tickets so a double tap cannot create two.

## 3. Switches the owner controls on the server

These are settings, not code. You may see different behaviour depending on them:

- `SLA_TARGET_PERCENT`: 99.5 by default, so the `sla` block is present; it is absent only if the owner sets 0.
- `WEEKLY_DIGEST_ENABLED`: the weekly email is on by default; each user can opt out with `PUT /digest/preference`.
- `MIDNIGHT_CARRY_OVER`: `assumed_outage_minutes` is always 0 when it is off.
- `RETENTION_ENABLED`: on by default; emails older than 90 days lose their address and text. Off means they are only counted.
- File storage (`R2_*`): attachments and kept export copies answer 503 / `stored: false` without it.

## Sidebars and hubs (phase 3B status)
Built: the consolidated sidebars (per role, by permission) and four tabbed hubs that hold the old pages unchanged. `TabbedPage` (components/dashboard) keeps the open tab in `?tab=`, hides tabs the person may not open, falls back to the first allowed tab or the registry, keeps opened tabs mounted so filters survive a switch (tabs that read an id from the path are mounted only while open), and sets `EmbeddedPageContext` so an embedded page's `DashboardPageHeader` drops its big title but keeps its sentence, actions and back link.
- **Customer:** Uptime Registry, Performance (tabs Overview, Sites, Reports and exports, Incident register), Requests (Disputes, Tickets, Acceptance).
- **Supervisor:** Uptime Registry, Approvals, Customer requests (Disputes, Tickets), Performance (Overview, Sites, Incidents, Exports, Maintenance).
- **Administrator:** Uptime Registry, Approvals, Customer requests, Performance (Overview, Exports, Calculation runs, Maintenance), Sites (Directory, Assignments), Users, Audit log, Settings (Rules, Downtime reasons, Closed months, Email log).
- **Auditor:** Uptime Registry, Performance (Overview, Reports, Exports if held, Maintenance), Audit log. **Reporter:** Uptime Registry, Earlier reports (`/daily-reports`, hand entry only for days before a site's registry start; My sites, Incidents, Corrections, Maintenance by their old routes and from the site panel).
- Old paths still open: a hub renders with the tab the path names (`/support-tickets/:id`, `/sites/:id`, `/incident-register/:id`, `/calculation-runs/:id` keep opening that record). They are served by the hub rather than redirected because the pages inside navigate by those paths. Canonical new paths: `/performance`, `/requests` (customer), `/customer-requests` (staff), `/site-directory`, `/settings`.
- New: the Downtime reasons tab (administrators) over `GET /downtime-reasons/all`, `POST /downtime-reasons`, `PATCH /downtime-reasons/:code`.
- The mobile bottom bar uses the same visibility rules as the sidebar and shows a More menu past five entries.

## Past reports (front end done)
Days now close by themselves at midnight, so the front end no longer drafts, checks or submits a registry day: the "reports ready" banner, "Fill report from registry" and "Request correction" are gone, the Approvals history asks for typed reports only (`source=manual`), and the reporter's page is "Earlier reports" (hand entry only before a site's registry start). A **Past reports** tab on the Uptime Registry (and the same box inside each site's panel, `?tab=past`) shows finished days for a period (last 7 or 30 days, this or last month, or custom, at most 92 days) for all sites or one: figure cards, an availability chart (dashed = assumed time counted as UP, solid = entered only), a minutes-DOWN chart (hatched = carried over), an hour-by-hour grid for one site, a table of days, the sites with the most DOWN time (all-sites view, each opening its own Past reports), the causes of outages (one site), a daily-summaries CSV, and for customers Dispute, Report as missing and Ask on each day. A day with no closed figures is a gap, never zero.

The all-sites view reads only `GET /registry/summary` (nothing from `/dashboard/overview`, `/dashboard/trend` or the first 200 outages); one site reads `GET /sites/:id/registry` and `GET /registry/outages`. The day fields the front end reads when present (all optional): `closed`, `carried_over_from`, `continues_next_day`, `revision`, `revised_at` on each day of `GET /sites/:id/registry`.

### What the backend now gives for Past reports (DECISIONS 084)
All five needs are met.

1. **`GET /registry/summary?from&to[&region&site_id&limit]`** (needs `registry.read`; scope is the person's sites). `from` and `to` are required local days, `to` at most yesterday (finished days only), at most 92 days; `limit` is how many sites to list by most downtime (default 10, 1 to 50). Anything else answers 400 in plain words; a `site_id` out of scope answers 404. Only sites on the registry are counted, each from its registry start date. Shape:

```json
{
  "from": "2026-11-01", "to": "2026-11-29", "sites_in_scope": 8,
  "days": [{
    "date": "2026-11-20", "sites": 6,
    "downtime_minutes": 180, "outages": 2,
    "availability_percent": 99.5,
    "assumed_minutes": 600,
    "closed_sites": 5, "closing_sites": 1, "carried_over_sites": 0,
    "generator_hours": 2.0
  }],
  "totals": {
    "availability_percent": 99.2, "downtime_minutes": 420, "outages": 5,
    "mttr_minutes": 84.0, "assumed_minutes": 9000,
    "sites": 6, "days": 29, "site_days": 150
  },
  "top_sites": [{
    "site_id": "...", "site_name": "...", "region": "South West",
    "availability_percent": 97.1, "downtime_minutes": 240, "outages": 2, "site_days": 29
  }],
  "top_sites_capped": false
}
```

   - **A gap is a gap.** A day with no site on the registry has `sites: 0` and `availability_percent: null`; draw a break, never zero. `totals.availability_percent` and `totals.mttr_minutes` are `null` when nothing is counted or nothing was restored.
   - **Availability** is weighted by site-minutes: 100 x (minutes counted - minutes down) / minutes counted. A day's `outages` counts an outage on every day it touches; `totals.outages` counts each outage once and `mttr_minutes` is the mean whole duration of the outages restored inside the range, so the totals do not equal the sum of the days.
   - **`assumed_minutes`** is up time nobody entered: draw it dashed, never as confirmed.
   - **Staff** read the registry's own figures (the same as a site's day view) and also get `generator_hours` (absent for a customer, never send it on).
   - **Customer:** only days with an approved report add figures. A counted site whose day has not closed is a `closing_site` and adds nothing to that day's minutes, so a day can read `sites: 3, closed_sites: 2, closing_sites: 1`: say so. `totals.outages` and `mttr_minutes` still count every outage in the range, like the outage list. Customers never get generator, grid, fuel, voltage, notes or fault text.
2. **`GET /registry/outages`** takes `region`; `total` was already the whole count (not the page) and still is.
3. **Closed registry days count as approved** in `/dashboard/overview`, `/dashboard/trend` and `exports/daily-summaries.csv` since DECISIONS 083 (they are approved reports); today appears there only after it closes at 00:10.
4. **`GET /daily-reports?source=manual|registry`** (anything else 400). Without it nothing changes.
5. **`GET /sites/:id/registry`** now takes up to 92 days a call (the 93rd answers 400).

## Days close themselves: what the API now gives (DECISIONS 083)

Nobody drafts, checks, submits or approves a registry day any more; the app must not offer it. The system closes yesterday at 00:10 Lagos time, as the account "Coloplus (automatic)" (it appears as `author_name` on such reports; it is never in the users list). For a registry day, `submit`, `approve`, `reject`, saving and `corrections` answer 409 with "this day is closed automatically from the uptime registry; change the registry entries instead", and the approvals inbox never lists one. `POST /sites/:id/daily-reports/from-registry` is gone.

New on each day of `GET /sites/:id/registry` (optional, shapes otherwise unchanged): `closed` (an approved report made from the registry exists), `revision` and `revised_at` (only after a late change gave the day a new revision; the earlier revision is kept and `superseded`), `carried_over_from` (date the site went down, only when the day opened down), `continues_next_day` (a closed day that ended down). `changed_after_approval` is removed. The customer `basis` has a new value `closing`: a registry day the system has not closed yet (a few minutes after midnight, or until a closed month is reopened); show it as "closing", never as UP. `awaiting_approval` now only means a day typed by hand.

A registry day's report has no intervals for time nobody entered (that time is assumed UP, labelled so) and its staff-only `notes` already say what carried over midnight; a quiet day has a report with no intervals. The overview `condition` for a registry site is the registry's live status (`available` or `outage_reported`), never `awaiting_update`; `sites_awaiting_update` can no longer count one. A day that still goes on is not counted as a day without a report.
