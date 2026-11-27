# Coloplus portal: 10-minute walkthrough

Portal: https://www.remotems.com · All data shown is test data on test sites.

**The idea in one line:** what the field team reports reaches the customer only after a second person approves it, every figure says how sure we are of it, and every step leaves a record.

## Who takes part

| Login | Role | Part in the walkthrough |
|---|---|---|
| David | reporter (field officer) | Enters the daily report and the fuel reading |
| Juwon | supervisor | Approves the report (a second person, never the author) |
| Admin | administrator | Shows the audit log |

Site used: **TEST-LAG-001** (Ikeja Allen Avenue), which has an agreed fuel rate of 6 litres per hour and a 1,000 litre tank.

## The three things to show

### 1. Nothing goes out unchecked (about 4 minutes)
| Step | Who | Do | What it shows |
|---|---|---|---|
| 1 | Reporter | Daily reports, TEST-LAG-001: mark an outage and submit **without** a reason | Refused in plain words: an outage needs a reason |
| 2 | Reporter | Add the reason and the generator hours, submit | Goes to "waiting for review" |
| 3 | Reporter | Look for an Approve button on the same report | There is none: a reporter cannot approve their own report |
| 4 | Supervisor | Reports to review, approve it | Approved, and from now on it cannot be edited, only corrected with a reason |

### 2. Fuel, always labelled an estimate (about 3 minutes)
| Step | Who | Do | What it shows |
|---|---|---|---|
| 5 | Reporter | TEST-LAG-001, Fuel: record a tank reading of 130 litres | Shown as an **estimate**, about 21.7 hours left, flagged **Low** |
| 6 | Reporter | Point at "provisional" on days nobody reported | Missing days are never counted as zero use; the level says it is an upper bound |

Note: a Low reading emails the field officers and supervisors on that site within 30 minutes. Fuel is visible to Coloplus staff only; the customer roles have no fuel access.

### 3. Every step has a record (about 2 minutes)
| Step | Who | Do | What it shows |
|---|---|---|---|
| 7 | Admin | Audit log | Each step above, with names, time and what changed. Nothing can be edited or deleted |

## If asked for more

Corrections, incidents (logged, acknowledged, published to the customer), disputes, support tickets, planned maintenance, site acceptance, CSV exports with a fingerprint. All built and tested by the team; the full test script is `TEST_PLAN_FULL.md`.

## Not claimed

- Fuel levels are estimates from deliveries, readings and the agreed rate, not tank sensors.
- The customer view (approved data only, no fuel, no internal notes) is tested by the team but is not part of this short walkthrough.
