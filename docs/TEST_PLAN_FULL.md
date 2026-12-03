# Coloplus full test: every role, every workflow

Portal: https://www.remotems.com · API health: https://api.remotems.com/healthcheck

This is the wide pass: every role, every workflow, and the fuel (diesel) count. It takes about two hours with everyone in the room, less if blocks C to H are split between two groups once block B is done. The 15-minute version is `TEST_PLAN_QUICK.md`; a deeper pass (concurrency, restore, load, midnight cases) comes later and is listed at the end.

Everything entered is test data and is wiped before real use. Mark each step **P** (pass), **F** (fail) or **B** (blocked). For every F write the screen, who you were signed in as, and the exact message on screen. An expected result of "refused" means the screen or the API says no in plain words, not that nothing happens.

> Role names have changed since this plan was written (DECISIONS 091): "supervisor" is now the NOC Manager and "reporter" the NOC Operators; Field Service Engineers and Head, Ops are new, and the customer is one role. Only the administrator needs two-step sign-in for now. Read the role names below with that in mind.

## Who is who

| Name | Role | Why this person |
|---|---|---|
| **Dennis** | reporter | Nominated by the NOC. Owns the Abuja and Ogun sites |
| **Chidinma** | reporter | Nominated by the NOC. Owns the Lagos sites |
| **Oluwaseun** | supervisor | Nominated by the NOC. First approver |
| **Juwon** | supervisor | The second supervisor, so the two-person rules can be tested |
| **David (reviewer)** | reviewer (the customer's decision-maker, stand-in) | The customer has not named anyone yet. David signs in as the customer for the customer-side steps |
| **David (admin)** | admin (a separate login from the reviewer one) | Runs users, periods, the email log and the audit log. Decides nothing about the work |

Not in this run: the auditor (read-only; nobody has been nominated) and the viewer (the customer's look-only role; the customer has named nobody). The viewer's limits, such as not being able to raise a dispute, are therefore not tested here. Add either if someone is named.

One browser holds one session, so use a separate browser profile or private window per login. David needs two: one as the customer's reviewer, one as admin.

## Set-up (David, as admin, before anyone starts)

- [ ] Health check answers `{"status":"ok"}`. Sites are loaded (10 `TEST-` sites).
- [ ] **Done on the server:** Oluwaseun is a supervisor, Juwon is a supervisor, David's `david@fusewall.africa` login is a reviewer, Dennis is invited as a reporter. A person has one role, and the admin changes it. Anyone whose role changed signs out and back in.
- [ ] Dennis has opened his invitation and set a password. If the email did not arrive, resend it from Users.
- [ ] Site assignments:

| Person | Sites |
|---|---|
| Chidinma | TEST-LAG-001, 002, 003 |
| Dennis | TEST-ABJ-001, TEST-ABJ-002, TEST-OGN-001 |
| Oluwaseun, Juwon | every TEST site, including TEST-KAN-001 and TEST-PHC-001 |
| David (reviewer) | every TEST site **except** TEST-KAN-001 and TEST-PHC-001 (on purpose: it proves the customer cannot see outside their list) |

- [ ] Sample history is in place (`seed-demo` ran). It covers TEST-LAG-001, 002 and 003 only, and leaves today empty. **TEST-ABJ-001, ABJ-002 and OGN-001 have no history at all**, which keeps the fuel numbers below predictable. Do not enter anything on TEST-ABJ-002 before block C.
- [ ] The sample items were raised by whoever `seed-demo` was run with, so some sample disputes and tickets show Oluwaseun as the person who raised them. Expected; ignore it.

## A. Sign-in and first look (about 10 minutes, everyone)

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| A1 | Everyone | Open the invitation, set a password | Works once. Using the same link a second time is refused | | |
| A2 | Everyone except Dennis and Chidinma | Enrol two-step sign-in (authenticator app) | Until enrolled you can do nothing. After, sign-in asks for the code. Dennis and Chidinma may skip it | | |
| A3 | Everyone | Write down every menu item you can see | Reporter: own sites, reports, corrections, incidents, maintenance. Supervisor adds approvals, disputes, tickets. Admin has users, assignments, audit log, periods, email log. Customer sees overview, sites, reports, incidents, disputes, tickets, acceptance. Compare with section 3 of the Roles Guide | | |
| A4 | Dennis | Open Sites | Only TEST-ABJ-001, TEST-ABJ-002, TEST-OGN-001 | | |
| A5 | Chidinma | Open Sites | Only the three Lagos sites. None of Dennis's | | |
| A6 | David (reviewer) | Open the address of TEST-KAN-001 | Not found, and no hint that it exists | | |

## B. Daily reports (about 15 minutes)

"Earlier day" below means three days ago. A report for an earlier day asks for a reason for being late; type any sentence.

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| B1 | Chidinma | Submit today's normal day for TEST-LAG-001: grid on, generator 0 | Submitted, waiting for review | | |
| B2 | Dennis | Submit today's outage day for TEST-ABJ-001 with **no** outage reason | Refused, says a reason is needed | | |
| B3 | Dennis | Submit it again with a reason and generator 6 hours | Accepted, waiting for review | | |
| B4 | Dennis | Submit the earlier day for TEST-ABJ-001 with **no** late reason | Refused, says to explain why it is late | | |
| B5 | Dennis | Submit it again with a late reason | Accepted | | |
| B6 | David (reviewer) | Open Reports | None of these three is visible (nothing approved yet) | | |
| B7 | Chidinma, Dennis | Look for a way to approve your own report | None | | |
| B8 | David (admin) | Look for a way to approve a report | None. Admin cannot approve | | |
| B9 | Oluwaseun | Approve Chidinma's TEST-LAG-001 | Approved, and it can no longer be edited | | |
| B10 | Juwon | Return Dennis's TEST-ABJ-001 outage day with the reason "Generator hours unclear" | Back on Dennis's Corrections screen, with the reason | | |
| B11 | Dennis | Fix it and resubmit | Waiting for review again | | |
| B12 | Oluwaseun | Approve the resubmitted day. Juwon approves the earlier day | Both approved | | |
| B13 | David (reviewer) | Refresh Reports | The approved days now show. No notes, no staff names, no fuel | | |
| B14 | Chidinma | Start a correction on today's TEST-LAG-001: generator 4.5 hours, with a reason | The original stays visible until the correction is approved | | |
| B15 | Juwon | Approve the correction | Original marked superseded, new revision current | | |
| B16 | David (reviewer) | Open the dashboard for TEST-ABJ-002 (no reports ever) | Time nobody reported reads **assumed**, with the days without a report counted beside it. Never "confirmed", never 0 | | |

**Hand-over:** Dennis, Oluwaseun and Juwon go to block C.

## C. Fuel and diesel (about 20 minutes)

Site: **TEST-ABJ-002**, which carries 6 litres per running hour and a 1,000 litre tank. The level is always an **estimate**: the last tank reading plus deliveries, less 6 L for every approved generator hour on an **earlier** day. **Today's hours are not taken off until tomorrow** (today is not over, and a reading already includes its own day's use). A day with no approved report is unknown, so the level is flagged provisional. Low means 24 hours of running time or less, which is 144 litres at this rate. The customer cannot see fuel at all. The app only reports today, so every number below is reachable from the screens.

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| C1 | Oluwaseun | Sites, TEST-LAG-003, Manage fuel | A dash and "No estimate yet for this site." No agreed rate, so never a guess | | |
| C2 | Dennis | My sites, TEST-ABJ-002, Fuel | Panel opens, no estimate yet | | |
| C3 | Dennis | Record a **delivery of 1,000 L**, When two days ago 09:00, note "driver Ade" | "Delivery recorded." 1,000 L, badge Estimated, banner "Check this estimate" (Provisional), Unreported days 2, "Started from an assumed-empty tank" | | |
| C4 | Dennis | Try a delivery of 1,500 L | Refused: more than the tank holds | | |
| C5 | Dennis | When tomorrow; litres 0; litres empty | "This can't be in the future." / "Litres must be more than 0." / "Enter the litres." | | |
| C6 | Dennis | **Reading of 930 L**, now | "Reading recorded." Small gap (70 L), no warning. Level 930 L, Unreported days 0, provisional gone | | |
| C7 | Dennis | **Reading of 130 L**, now | Warning note (800 L lower). 130 L, about 21.7 h, banner "Low fuel", badge Low on Overview and My sites | | |
| C8 | Dennis, Oluwaseun, Supervisor 2 | Within 30 minutes, check email | One "Fuel running low" each, saying it is an estimate. **Chidinma and the customer get none.** No second email while it stays low. If email is not live, check the Email log | | |
| C9 | Dennis | **Delivery of 500 L**, now | 630 L. Low clears | | |
| C10 | Dennis | **Delivery of 600 L**, now | Saved, banner "The estimate exceeds the tank capacity." (1,230 L in a 1,000 L tank) | | |
| C11 | Dennis | Entry history | No Actions column. A field officer cannot void | | |
| C12 | Oluwaseun | Manage fuel, Entry actions, Void on the 600 L entry: reason "x", then "Entered twice by mistake" | Short reason refused ("at least 5 characters"). Then "Entry voided.", badge Voided, level back to 630 L | | |
| C13 | Customer | Look for fuel on every screen and export | Nothing, anywhere | | |
| C14 | Dennis | TEST-OGN-001 (4 L/h, 600 L tank): delivery of 600 L now. Submit today's report as an outage with 5 generator hours. Oluwaseun approves | Today the tank shows 600 L (today's hours are not taken off yet) | | |
| C15 | Dennis | **Tomorrow morning**, open TEST-OGN-001 fuel again | **580 L** (600 less 5 h x 4 L/h). Hours run since anchor 5, Litres consumed 20 | | |
| C16 | David (admin) | Audit log, search for the voided delivery | One "fuel voided" row naming Oluwaseun and the reason | | |

**Hand-over:** Dennis goes to block D.

## D. Incidents (about 20 minutes)

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| D1 | Dennis | Log a **critical generator-failure incident** on TEST-ABJ-002: outage, started this morning | Appears as Reported | | |
| D2 | David (reviewer) | Open Incidents | **Not** visible (not published) | | |
| D3 | Oluwaseun | Acknowledge it. Try to move it to In progress without an owner | Refused: needs an owner | | |
| D4 | Oluwaseun | Name an owner, then move to In progress, then add an update | Each step recorded | | |
| D5 | Dennis | Mark it restored with a time **in the future** | Refused | | |
| D6 | Dennis | Mark it restored with a time **before it started** | Refused | | |
| D7 | Dennis | Mark it restored with the real time | Restored | | |
| D8 | Dennis | Look for a way to verify or close | None | | |
| D9 | Oluwaseun | Verify with **no note** | Refused | | |
| D10 | Oluwaseun | Verify with a note and an observation time **before** the restoration | Refused | | |
| D11 | Oluwaseun | Verify with a note and a time after the restoration | Verified | | |
| D12 | Oluwaseun | Close with no root cause, then with one | Refused, then Closed | | |
| D13 | Oluwaseun | Publish it. Publish it again | Customer can see it. The second publish changes nothing | | |
| D14 | David (reviewer) | Open the incident | Visible. No internal notes, no owner, no staff names | | |
| D15 | Juwon | Log a minor electrical-fault incident on TEST-ABJ-001, acknowledge, assign himself, move to In progress, mark it restored | Restored, with Juwon as who recorded it | | |
| D16 | Juwon | Try to verify his own restoration | Refused: needs someone else | | |
| D17 | Oluwaseun | Verify it | Verified | | |
| D18 | Dennis | Ask for a correction to the start time of the D1 incident (an hour earlier, with a reason) | Requested. The original stands | | |
| D19 | Dennis | Try to approve it | No way to | | |
| D20 | Juwon | Approve it | Start time changed, with a trail of who asked and who decided | | |
| D21 | Oluwaseun | Reopen the D15 incident (verified, not closed) with **no** reason, then with one | Refused, then back to In progress. The earlier restoration and verification no longer count | | |
| D22 | Oluwaseun | Try to reopen the closed D1 incident | Refused. A closed incident is frozen | | |

## E. Disputes (about 15 minutes)

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| E1 | David (reviewer) | Open Disputes before raising any | The two sample disputes show (TEST-LAG-001 and TEST-LAG-002), with no internal comments and no staff names | | |
| E2 | Dennis, Chidinma | Look for disputes | Not visible to reporters | | |
| E3 | David (reviewer) | Raise a dispute on Dennis's approved TEST-ABJ-001 day: "Duration looks too short", category wrong duration | Created, and the figure shows as questioned | | |
| E4 | Oluwaseun | Take it into review, then ask for evidence | It now waits on **David (reviewer)** | | |
| E5 | David (reviewer) | Comment with the evidence | Back in review | | |
| E6 | Oluwaseun | Resolve it as **upheld**, without agreeing a correction | Refused: the correction comes first | | |
| E7 | Oluwaseun | Agree the correction. Dennis makes the correction on that report. Juwon approves it | Corrected report is current | | |
| E8 | Oluwaseun | Resolve as upheld, naming the corrected report | Resolved | | |
| E9 | David (reviewer) | Acknowledge and close it | Closed. Closed is final | | |
| E10 | David (reviewer) | Raise a second dispute on another day, then withdraw it | Withdrawn | | |
| E11 | David (reviewer) | On the **sample** closed dispute (TEST-LAG-002), try to reopen it | Either reopens with a reason or says closed is final; write down which | | |

## F. Support tickets (about 10 minutes)

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| F1 | David (reviewer) | Raise a high-priority ticket on TEST-LAG-002, category generator fault | Created | | |
| F2 | Dennis, Chidinma | Look for tickets | Not visible to reporters | | |
| F3 | Oluwaseun | Start it, reply publicly, add an **internal** comment, link the published incident from D1, resolve with a note | Each step recorded | | |
| F4 | David (reviewer) | Open the ticket | The public reply and the resolution show. The internal comment does **not**. The linked incident shows because it is published | | |
| F5 | David (reviewer) | Reopen it, giving a reason | Open again | | |
| F6 | Oluwaseun | Resolve it again | Resolved | | |

## G. Planned maintenance (about 10 minutes)

The notice period, longest window and monthly cap are proposals the customer has not agreed. Write down the number each message quotes.

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| G1 | Chidinma | Request a window on TEST-LAG-002 starting in 2 hours | Refused for too little notice, naming the rule | | |
| G2 | Chidinma | Request a window longer than a day, then one that runs past midnight | Refused each time, naming the rule | | |
| G3 | Chidinma | Request a valid window next week | Requested | | |
| G4 | Chidinma | Look for a way to approve it | None | | |
| G5 | Oluwaseun | Approve it | Approved | | |
| G6 | Dennis | Request a window on TEST-OGN-001, then cancel it | Cancelled by the requester | | |
| G7 | Juwon | Request a window on TEST-ABJ-001. Try to approve it | Cannot approve his own | | |
| G8 | Oluwaseun, or David (admin) | Reject it with a reason | Rejected, reason recorded | | |
| G9 | David (reviewer) | Open maintenance (or the site screen) | Approved windows show. **No** name of who asked or who decided | | |

## H. Site acceptance (about 10 minutes)

Site: **TEST-ENU-001**, which starts as pending acceptance.

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| H1 | Oluwaseun | Start acceptance, mark built, then ready for inspection with a dossier | The stage moves each time | | |
| H2 | Oluwaseun, Juwon | Look for a way to inspect, accept or reject | None. Only the customer's reviewer decides | | |
| H3 | David (reviewer) | Record the inspection, then reject with **no reason**, then with one | Refused, then rejected. It goes back to Coloplus | | |
| H4 | Oluwaseun | Fix it, mark ready again. Put it on hold, then resume | Each step recorded | | |
| H5 | David (reviewer) | Inspect, then accept | The site becomes **active** | | |
| H6 | Oluwaseun | Try to change the stage after that | Refused. Accepted is final | | |

## I. Dashboards, figures and exports (about 10 minutes)

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| I1 | Dennis | On TEST-ABJ-001, write down what he typed for the outage day (hours, status) and what the dashboard shows for outage and served time | They agree with a hand sum. Write both down | | |
| I2 | David (reviewer) | Open the dashboard for the last 7 days | Customer sees approved figures only, with the data quality shown (days reported out of days). TEST-ABJ-002 with only a few reports reads poor | | |
| I3 | David (reviewer) | Open "how this was calculated" on any figure | Shows the reports used. Nothing shown without where it came from | | |
| I4 | David (reviewer) | Download each CSV export he is offered | Unreported days are **blank, not 0**. No fuel, no staff names, no internal notes | | |
| I5 | Oluwaseun | Open Alerts. Acknowledge one, then acknowledge all | Alerts clear | | |
| I6 | Juwon | Open the supervisor overview | Lists only his sites, with what needs approval | | |

## J. Email and alerts (about 5 minutes, needs email live)

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| J1 | David (admin) | Open the Email log | Every invitation and the fuel-low email, each marked delivered or failed. Retry a failed one | | |
| J2 | Oluwaseun | Open Settings and switch the weekly summary off, then on | Saved | | |
| J3 | Dennis, Oluwaseun | Check the inbox for "report overdue" emails on a site nobody reported | Only people on that site were emailed | | |

## K. Admin and control (about 15 minutes, David as admin)

| # | Who | Do | Expect | Result | Notes |
|---|---|---|---|---|---|
| K1 | David (admin) | Try to deactivate your own admin account, then change your own role | Both refused | | |
| K2 | David (admin) | Deactivate David (reviewer). He then clicks anything | He is refused on the next click. Reactivate afterwards | | |
| K3 | David (admin) | Remove Dennis from TEST-ABJ-001 | On his next load it is gone from his list. His earlier reports stay on record | | |
| K4 | David (admin) | Give TEST-LAG-003 a rate of 5 L/h and a tank of 800 L (Sites, Edit), then have Chidinma record a 400 L reading | Fuel panel now shows a number, with the reading as its anchor | | |
| K5 | David (admin) | Reset Oluwaseun's two-step sign-in, then he enrols again | Old code no longer works. Re-enrolment works | | |
| K6 | David (admin) | Close last month in Periods, then reopen it with a reason | Closing stores that month's figures. Reopening needs a reason. Names shown, not ids | | |
| K7 | David (admin) | Open Calculation runs | The run saved at closing is listed, with who made it | | |
| K8 | David (admin) | Open the audit log. Search by site and by person | A row for each step above, names not ids. Nothing can be edited or deleted | | |
| K9 | David (admin) | Look through every admin screen | No raw ids anywhere. Write down each screen that still has one | | |
| K10 | Chidinma | **Last:** enter a wrong password 5 times | Locked for 15 minutes, plain message. Skip if she needs the account straight after | | |

## Not in the app yet (do not mark F)

Checked against the screens on 17 November 2026. The rules allow these, the app does not offer them yet:

- **Reporting any day except today** (affects B4 and B5, the late-reason steps, which only appear after the 18:00 cut-off).
- **Incidents:** no screen to name an owner (it asks for a pasted user ID), to move an incident to In progress, or to reopen one (D3 owner part, D4, D21, D22), and supervisors cannot log an incident, only field officers can (D15, D16, D17).
- **Verified, then closed order:** publish to the customer before closing, because a closed incident cannot be published.
- **Viewer role:** not tested, no one holds it.

The team version of this plan, with the real menu and button names, is the page "Coloplus Team Test Guide" (published as an Artifact).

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

## Not covered yet (the deeper pass)

Two people editing one report at once; an outage that crosses midnight; importing sites with bad rows; file attachments (need the file store switched on); a restore from backup; the weekly summary email itself; rate limiting under load; the auditor role; and a full read of every error message for wording.

## After the run

Before real data goes in, the database is wiped (drop it, run migrate, create the admin, re-invite everyone), so testers should expect their accounts and the sample history to disappear.
