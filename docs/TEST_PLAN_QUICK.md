# Coloplus quick test: 15 to 20 minutes

Portal: https://www.remotems.com · API health: https://api.remotems.com/healthcheck

> Role names have since changed (DECISIONS 091): "supervisor" is now the NOC Manager, "reporter" the NOC Operators, and the customer is one role. Read the role names below with that in mind.
>
> This 15-minute version uses the earlier test roster (Oluwaseun as the customer's reviewer). The Coloplus NOC has since named Dennis and Chidinma as reporters and Oluwaseun as supervisor, so the full run in `TEST_PLAN_FULL.md` uses that roster and is the one to follow.

Everything entered is test data and will be wiped before real use. The run is one continuous flow: each step hands over to the next person, so follow the numbers in order. Mark each step **P** (pass), **F** (fail) or **B** (blocked). For every F write the screen, who you were signed in as, and the exact message on screen.

## Who is who

| Name | Role | Does |
|---|---|---|
| **Chidinma** | reporter | Submits reports, logs incidents, requests corrections and maintenance |
| **David** | supervisor (and, separately, admin) | First approver, disputes, acceptance. As admin: audit log and checks |
| **Juwon** | supervisor | Second approver, incidents, tickets |
| **Oluwaseun** | reviewer (the customer's view) | Sees approved data only, raises disputes and tickets, decides acceptance |

Use a separate browser profile or private window per login, because one browser holds one session. David needs two: one as supervisor and one as admin.

## Before you start (David, once)

- [ ] Health check answers `{"status":"ok"}`.
- [ ] Sites are loaded (10 `TEST-` sites).
- [ ] All four have accepted their invitation, set a password and enrolled two-step sign-in (Chidinma's is optional).
- [ ] Site assignments: Chidinma, David and Juwon have TEST-LAG-001, 002 and 003; David and Juwon also have TEST-ENU-001. Oluwaseun has every site except TEST-KAN-001 and TEST-PHC-001.
- [ ] Sample history is in place (`seed-demo` has been run). It leaves **today** empty on purpose.

## What the sample history already holds

Nothing here needs testing; it is there to look at and work with. Everything it created starts with "Sample:" or is dated before today.

- **TEST-LAG-001, 002, 003:** approved reports for the last three days. TEST-LAG-001 also has one corrected day (the original shows as superseded). TEST-LAG-002 has one report returned for a fix, waiting on Chidinma's Corrections screen.
- **Incidents:** one closed and published (Oluwaseun can see it), one in progress, one just reported.
- **Disputes:** one open on TEST-LAG-001, one closed. **Tickets:** one open on TEST-LAG-001, one resolved.
- **Maintenance:** one window waiting for approval and one approved, both on TEST-LAG-001, a few days ahead.

## The run

Steps in the same block can be done at the same time by the people named. Do not start the next block until everyone has marked the current one.

### Block A: look before touching (about 2 minutes)

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| 1 | Oluwaseun | Open Sites and Reports | Earlier days show (the sample history). Time nobody reported reads "assumed", never "confirmed". Nothing from today yet | | |
| 2 | Oluwaseun | Open the address of TEST-KAN-001 | Not found, no data | | |

**Hand-over:** tell Chidinma to start.

### Block B: reports go in (about 3 minutes)

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| 3 | Chidinma | Submit today's normal day for TEST-LAG-001: grid on all day, generator 0 | Submitted, waiting for review | | |
| 4 | Chidinma | Submit today's outage day for TEST-LAG-003 first with no outage reason | Refused with a plain message | | |
| 5 | Chidinma | Submit it again with a reason | Accepted, waiting for review | | |
| 6 | Oluwaseun | Refresh Reports | Today's two reports are **not** visible (not approved yet) | | |

**Hand-over:** tell David and Juwon the two reports are waiting.

### Block C: approvals (about 3 minutes)

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| 7 | David (supervisor) | Approve today's TEST-LAG-001 | Approved, and it can no longer be edited | | |
| 8 | Juwon | Approve today's TEST-LAG-003 | Approved | | |
| 9 | Chidinma | Try to approve her own report | No way to do it | | |
| 10 | Oluwaseun | Refresh Reports | Both of today's reports now visible. No internal notes, staff names or fuel | | |

**Hand-over:** tell Chidinma to request a correction.

### Block D: corrections (about 3 minutes)

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| 11 | Chidinma | Request a correction on today's TEST-LAG-001 (generator 4.5, with a reason) | The original stays until the correction is approved | | |
| 12 | Juwon | Approve the correction | Original marked superseded, new revision current | | |
| 13 | Chidinma | Open Corrections, fix and resubmit the returned TEST-LAG-002 report (from the sample history) | Goes back for review | | |
| 14 | David (supervisor) | Approve it | It shows as approved | | |

**Hand-over:** tell Chidinma to log the incident.

### Block E: incidents, disputes and tickets (about 6 minutes)

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| 15 | Chidinma | Log a high power-outage incident on TEST-LAG-003 | Appears as Reported | | |
| 16 | Juwon | Acknowledge it, then publish it to the customer | Oluwaseun now sees it, with no internal notes | | |
| 17 | Oluwaseun | Raise a dispute on TEST-LAG-003 ("Duration looks wrong") | Dispute created, the figure shows as questioned | | |
| 18 | David (supervisor) | Take the **sample** open dispute on TEST-LAG-001: under review, ask for evidence, resolve as not upheld | Each step recorded. A step the rules refuse says why | | |
| 19 | Oluwaseun | Acknowledge and close that dispute | Closed | | |
| 20 | Oluwaseun | Raise a support ticket on TEST-LAG-002 | Ticket created | | |
| 21 | Juwon | On the sample open ticket: reply publicly, add one internal comment, resolve | Oluwaseun sees the public reply and **not** the internal comment | | |

**Hand-over:** tell Chidinma to request maintenance.

### Block F: maintenance and acceptance (about 3 minutes)

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| 22 | David (supervisor) | Approve the sample maintenance window that is waiting | Approved | | |
| 23 | Chidinma | Request a new maintenance window on TEST-LAG-002 | Requested. She cannot approve it herself | | |
| 24 | Juwon | Approve it | Approved | | |
| 25 | David (supervisor) | Start acceptance on TEST-ENU-001: built, then ready for inspection | Stage moves each time | | |
| 26 | Oluwaseun | Mark it inspected, then accepted | Site becomes active | | |

**Hand-over:** tell David (admin) everything is in.

### Block G: David's checks as admin (about 3 minutes)

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| 27 | David (admin) | Open the audit log | Names shown, not ids. Nothing can be edited or deleted. A row for each step above. The sample history appears under Chidinma's, David's and Juwon's names (expected, decision 073) | | |
| 28 | David (admin) | Look through every admin screen | No raw ids anywhere. Write down each screen that still has one | | |
| 29 | Oluwaseun | Download one CSV export | Unreported days are blank, not 0 | | |
| 30 | Chidinma | **Last, optional:** enter a wrong password 5 times | Locked for 15 minutes, with a plain message. Skip it if she needs the account straight after | | |

## Capture

Each person fills this in once at the end and sends it to David.

```
Name:
Date/time of run:
Passed (step numbers):
Failed (step number, screen, signed in as, exact message):
Blocked (step number, why):
Anything confusing but not broken:
```

## After the run

Before real data goes in, the database is wiped (drop it, run migrate, create the admin, re-invite everyone), so testers should expect their accounts and the sample history to disappear.
