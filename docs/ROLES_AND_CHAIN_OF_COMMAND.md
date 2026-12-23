# Roles and chain of command

Who can do what in Coloplus, and who has to hand over to whom. Written from the permission grants and the service rules in the backend. A person has exactly one role. **What follows is the default set, as migration 00039 leaves it (DECISIONS 091): the administrator can make, rename and delete roles and change what each may do (Settings, Roles and access; DECISIONS 087, 091), so the permissions on a live system can differ from this page.** What never changes: nobody approves their own work, the administrator role keeps its user, role and all-site rights, and the customer's limited view of records. Where a screen differs from this page, the rule here is what the system enforces.

## The short version

- **Coloplus side:** NOC Operators and Field Service Engineers (do the work in the field and the control room), NOC Manager (decides), Head, Ops (approves planned maintenance, otherwise reads), Administrator (runs the system, decides nothing about the work), and an Auditor role that is available and unused (reads).
- **Customer side:** one role, customer (looks, raises disputes and tickets, decides site acceptance).
- **Nobody approves their own work.** Late registry entries, report corrections, incident corrections, incident restoration (verified by someone other than who recorded it) and maintenance windows all need a second person.
- **Who approves what:** the NOC Manager approves late entries, corrections and restorations. **Head, Ops approves planned maintenance** (the administrator can too; neither approves their own request). The NOC Manager does not request or approve maintenance.
- **A person only ever sees the sites they were given** (the administrator sees all). Customer roles also see only what Coloplus has approved or published.
- **In the chain-of-command tables below,** "reporter" means the NOC Operators and Field Service Engineers (who record and report), and "supervisor" means the NOC Manager (who approves and runs incidents).

## Who the role is

| Role | Who | Signs in with two-step | Sees |
|---|---|---|---|
| Administrator (`admin`) | Coloplus system owner | Required | Everything it is allowed to read, on every site |
| NOC Manager (`supervisor`) | Head of the NOC | Optional | Internal records on their sites |
| NOC Operators (`reporter`) | NOC operators | Optional | Internal records on their sites |
| Field Service Engineers (`field_service_engineer`) | Engineers who visit sites | Optional | Internal records on their sites |
| Head, Ops (`head_ops`) | Head of operations | Optional | The registry, fuel, incidents and maintenance on their sites, read-only |
| Auditor (`auditor`) | Coloplus management or auditor, not used by the table | Optional | Reports, maintenance, alerts and the audit log, read-only, on their sites |
| Customer | A person at the customer | Optional | Approved and published records on their sites |

Two-step sign-in is required for the administrator only, for now. The administrator can require it of any role from Roles and access; anyone who has turned it on is asked for the code at every sign-in. Five wrong passwords lock an account for 15 minutes.

## Role by role

### NOC Operators and Field Service Engineers (`reporter`, `field_service_engineer`)

The two hold the same set; the one difference is that **Field Service Engineers request planned maintenance and the NOC Operators do not.**

**Does**
- Marks a site UP, DOWN or pending confirmation, with the reason (a DOWN opens its incident), changes the power mode, and enters earlier changes (an entry more than 6 hours old waits for the NOC Manager).
- Checks a site in: says it was up from where it was last tracked until now, with any downtime in that time beside it (DECISIONS 106). No second person is needed, but downtime more than 6 hours old waits for the NOC Manager, and a check-in made after the fact counts as late or missed, never on time. Voids their own check-in with a reason.
- Writes and submits the daily report for each of their sites **only for days before the site started on the uptime registry**; from then on the day closes itself.
- Starts a correction on an approved report, with a reason. The original stays until the correction is approved.
- Logs incidents, adds notes, and marks an incident restored (with the time power actually came back).
- Asks for a change to an incident's start or restored time (an incident correction).
- Records fuel deliveries and tank readings.
- Field Service Engineers only: asks for a planned maintenance window.

**Cannot**
- Approve or return any report or late entry, including their own.
- Acknowledge, assign, verify, close or publish an incident, or write anything the customer will see.
- Approve any maintenance, edit sites, or see customer disputes or tickets.

**Hands over to:** the NOC Manager (and, for maintenance, Head, Ops).

### NOC Manager (`supervisor`)

**Does**
- Approves or rejects late registry entries and voids a wrong entry; approves a report typed by hand (never one they wrote themselves), a report correction and an incident correction. A day on the uptime registry is closed by the system.
- Runs incidents: acknowledges, assigns an owner, moves to in progress, verifies, closes, and **publishes** to the customer.
- Is Coloplus's side of disputes: reviews, asks for evidence, agrees a correction, resolves.
- Works support tickets: starts, replies publicly, adds internal notes that the customer never sees, resolves.
- Runs acceptance: builds, declares a site ready for inspection, puts it on hold or resumes it.
- Records fuel, and can void a mistaken fuel entry with a reason.
- Voids anyone's mistaken check-in with a reason, and reads reporting compliance: how often each site was checked in on time, late or not at all (`registry.compliance`, DECISIONS 106; Head, Ops and the administrator hold it too, the customer never does).
- Downloads CSV reports, reads the audit log, and chooses who is emailed about a site.
- Can also mark sites UP or DOWN, log incidents and read maintenance windows.
- **Runs the people and the sites** (DECISIONS 092): adds the NOC team and the customer's users, changes their name, role (among the roles they may hand out), active state and site scope, resends an invitation and resets a lost two-step sign-in; creates and edits sites (single, or a CSV import) and sets their operating values (the five kW ranges a site needs to go live, fuel rate, tank, threshold, start date). A site they create is assigned to them.

**Cannot**
- Review their own entry, or inspect, accept or reject a site (only the customer decides acceptance).
- Request or approve planned maintenance.
- Make, change or reset an administrator or anyone whose role can manage people or roles, or hand out such a role (the server refuses). They also cannot make, rename, delete or edit roles, keep the downtime reasons list, sign everyone out, or close months: those stay with the administrator.
- See sites they were not given: they stay scoped to their own sites, plus the ones they create.

**Hands over to:** the customer (publishing, dispute outcome, ready for inspection), or to a second approver (anything they started themselves).

### Head, Ops (`head_ops`)

**Does**
- Reads the Uptime Registry, fuel, incidents, planned maintenance and daily reports on their sites.
- **Approves or rejects planned maintenance windows** requested by the Field Service Engineers (never their own).

**Cannot**
- Record anything: no status entries, fuel, incidents or reports.
- See disputes or tickets, download exports or read the audit log, or edit sites.

### Administrator (`admin`)

**Does**
- Invites, edits, disables users and sets which sites each person can see.
- Makes, renames, deletes and edits roles (Roles and access), and chooses which roles need two-step sign-in.
- Creates, imports and edits sites and their operating values (the five kW ranges, fuel rate, tank, fuel threshold), and closes reporting periods.
- Reads the audit log, reports, incidents, disputes, tickets and acceptance, and exports figures.
- Requests and approves maintenance windows (but not their own request).

**Cannot**
- Approve or return reports or late entries, manage incidents, handle disputes or tickets, or run acceptance. Those belong to the NOC Manager.
- Edit or delete anything in the audit log. It is append-only.
- Lose its own user, role and all-site rights, or two-step sign-in.

**Hands over to:** nobody. Admin is the account that sets up who everyone else is.

### Auditor (`auditor`)

Read-only. Reads reports, maintenance, alerts and the audit log on the sites chosen for them. Cannot change anything. The CEO's table does not use it; it stays available.

### Customer

**Does**
- Reads the Uptime Registry for their sites as staff do (up or down and why, generator and grid, fuel, power, today live; DECISIONS 087) and approved reports and published incidents. A site is UP until a change is recorded and DOWN until it is recorded back up; the customer is never shown assumed or unconfirmed time (DECISIONS 085).
- Raises disputes about a figure, and comments on them. Supplies evidence when asked, withdraws a dispute, acknowledges a resolution and closes it, or reopens it.
- Raises support tickets, comments, and reopens a ticket that was resolved.
- **Inspects, accepts or rejects a site** during acceptance.
- Downloads CSV exports.

**Cannot**
- See drafts, rejected reports, internal notes, staff names or the audit log, or any site outside their list.
- Approve reports or work disputes and tickets from Coloplus's side.

**Hands over to:** the NOC Manager.

## The chain of command, workflow by workflow

Each row is one handover. "Needs a different person" means the same person cannot do both steps.

### Daily report

1. **Reporter** submits the day.
2. **Supervisor** approves, or returns it with a reason. Needs a different person from the author. An admin cannot.
3. Once approved the report cannot be edited. The customer can now see it.
4. To change it, the **reporter** starts a correction with a reason. A **supervisor** approves it, again a different person. The original is marked superseded and the new revision becomes current.
5. A returned report goes back to the reporter's Corrections screen to fix and resubmit.

### Incident

1. **Reporter or supervisor** logs it (category, severity, outage or no outage, when it started).
2. **Supervisor** acknowledges it and names an **owner**. Work cannot start until it has an owner.
3. The **reporter or supervisor** marks it restored with the real time power came back. A target time never counts.
4. **Supervisor** verifies it, with a note and the time of the confirming observation, and never the person who recorded the restoration. Then a supervisor closes it, and the root cause is required.
5. **Supervisor** publishes it to the customer when ready. Until then the customer sees nothing. Publishing twice changes nothing.
6. A restored incident can be reopened to in progress, with a reason.
7. To fix a wrong start or restored time, the **reporter** asks for a correction, a **supervisor** decides it, and never the same person.

### Dispute

1. **Customer** raises it: what is wrong, which figure, the period.
2. **Supervisor** takes it into review. It is theirs from then on.
3. **Supervisor** may ask for evidence, and the dispute then waits on the **customer**, who answers with a comment and moves it back to review.
4. **Supervisor** settles it one of two ways:
   - **Not upheld:** resolve with an explanation.
   - **Upheld:** first agree the correction, make it through the normal correction path, then resolve naming the corrected report.
5. **Customer** acknowledges and closes it, or reopens it with the reason they do not accept it.
6. **Customer** can withdraw it while it is open, under review or awaiting evidence. Closed is final.

Whose move it is is recorded: Coloplus while it is open, under review or an agreed correction; the customer while it awaits evidence or waits to be acknowledged.

### Support ticket

1. **Customer** raises it with a category and a priority.
2. **Supervisor** starts it, replies publicly, adds internal notes (never shown to the customer), links an incident if there is one.
3. **Supervisor** resolves it with a note saying how.
4. **Customer** can reopen a resolved ticket and must say why. A supervisor can also take it back into work.

### Planned maintenance

1. **Field Service Engineer** (or the administrator) requests a window with a reason.
2. **Head, Ops** (or the administrator) approves or rejects it. Nobody can decide their own request. The NOC Manager does neither.
3. A requester can cancel their own request.
4. An approved window is taken out of the site's eligible time, so it does not count against availability.

The notice period, longest window and monthly cap are proposals until the customer agrees them. A window must fit inside one day.

### Site acceptance

1. **Supervisor** starts it and builds.
2. **Supervisor** marks built, then declares the site ready for inspection with a dossier.
3. **Customer** records the inspection, then accepts or rejects. Rejecting needs a reason. A rejected site goes back to Coloplus to fix.
4. Either side can put it on hold and resume it. **Accepted is final** and the site becomes active.

Acceptance is kept apart from reporting. Reporting well never counts as acceptance.

## What each record type means

### Incident category (what physically went wrong)

| Category | Meaning |
|---|---|
| Grid loss | The utility supply failed |
| Building supply loss | The supply from the building failed |
| Generator failure | The generator would not start or stopped |
| Low fuel | Fuel is running short |
| Battery failure | The batteries failed |
| Rectifier fault | A rectifier failed |
| Electrical fault | Another electrical fault |
| Access restriction | The team cannot get into the site |
| Other | Anything else |

An incident also carries a **severity** (critical, major, minor) and an **impact**: *outage* (service was interrupted) or *no outage* (a fault that did not interrupt service).

### Dispute category (what the customer thinks is wrong with a figure)

| Category | Meaning |
|---|---|
| Incorrect outage | An outage that is recorded wrongly |
| Missing outage | An outage that is not recorded |
| Incorrect served | Time shown as served that was not |
| Wrong duration | The length is wrong |
| Wrong metric | A computed figure such as availability is wrong |
| Missing report | A day has no report |
| Other | Anything else |

A dispute can name the figure it is about: availability, coverage, outage minutes, served minutes or other.

### Ticket category (a request for help)

Power outage, low fuel, generator fault, equipment fault, access restriction or other. The **priority** (low, medium, high, critical) is what the customer asked for. Coloplus does not read it as an incident severity.

### Incident, dispute or ticket: which one?

| If the customer wants… | Use | Raised by | Handled by |
|---|---|---|---|
| Coloplus to know about a fault at a site | **Incident** | Reporter or supervisor (Coloplus side only) | Supervisor |
| A figure Coloplus published to be changed | **Dispute** | Customer | Supervisor |
| Help, information or a fix, with no claim that a figure is wrong | **Ticket** | Customer | Supervisor |

A ticket can be linked to an incident. The customer is only told about the incident once it has been published.

## What the system does not have

- **No ranking between supervisors.** Two supervisors are equals; the control is that a second person must decide.
- **No automatic escalation up a ladder.** Overdue incident updates alert the supervisors who manage that site, nothing further.
- **No customer manager above the customer role.** Whoever holds it is the customer's decision-maker.
