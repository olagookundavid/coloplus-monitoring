# Mini test: the Uptime Registry, end to end

About 30 minutes, run on the live system before the hand-over. It walks one test site through the whole life of an outage with three accounts, so it also proves the NOC Manager can add people and sites. Afterwards the wipe in `docs/NOC_HANDOVER.md` removes everything it created.

**You need:** your administrator account, and two email addresses you control for test accounts (a `+tag` alias works, for example `you+manager@gmail.com`, `you+operator@gmail.com`). Use a private window or a second browser for each account.

Tick each box. Where the result is not what is written, note the step and what you saw.

## Part A: set up (about 10 minutes)

| | Who | Do | Expect |
|---|---|---|---|
| [ ] A1 | Admin | Users, **Invite user**: name "Test Manager", the first alias, role **NOC Manager**, no sites | Invitation email arrives; the person shows as invited |
| [ ] A2 | Test Manager | Open the email link, choose a password, sign in | The sidebar shows Uptime Registry, Approvals, Customer requests, Performance, **Sites**, **Users**. No Settings. |
| [ ] A3 | Test Manager | Users: try to invite someone as an administrator | The role is not offered. |
| [ ] A4 | Test Manager | Sites, **New site**: Tenant ID `ZZ-001`, Site ID `ZZ-001`, name "ZZ Test Site", state Lagos, power sources **Grid and Generator** | The site appears in the list |
| [ ] A5 | Test Manager | Open the site in the Uptime Registry, set operating values: **start date yesterday** (so the late entries in C4 fall inside it), fuel use 10 L per hour, tank 1000 L, low-fuel threshold 800 L; then, under **kW ranges** on the Settings tab, a lowest and highest kW for each of the five periods (e.g. 2 to 4) | Saved. Today shows as a day in progress; yesterday reads UP. The Power tab shows readings once the site is live. |
| [ ] A6 | Test Manager | Users, **Invite user**: name "Test Operator", the second alias, role **NOC Operators**, site ZZ Test Site | Invitation arrives |
| [ ] A7 | Test Operator | Accept the invitation and sign in | Sees Uptime Registry with ZZ Test Site only |
| [ ] A8 | Test Manager | On the site, **Who is emailed**: the site-down emails go to the Test Manager | Saved; the dropdown lists only people who can see the site |

## Part B: an outage (about 10 minutes)

| | Who | Do | Expect |
|---|---|---|---|
| [ ] B1 | Operator | **Mark DOWN**, cause: Grid, then "Grid outage", time now | The site turns DOWN; an incident number appears |
| [ ] B2 | Manager | Check email | A site-down email arrives (to the recipients chosen in A8) |
| [ ] B3 | Operator | Row menu, **Add fuel or tank reading**: 900 L | Fuel shows 900 L |
| [ ] B4 | Operator | Row menu, **Change power mode**, choose **Generator** | The site shows **Generator running**; fuel starts to fall as an estimate, labelled Estimated |
| [ ] B5 | Operator | **Mark UP**, time now | The site turns UP; the incident is restored |
| [ ] B6 | Manager | Open the incident (from the site, or Performance), verify it, record the root cause, then close it | Closing needs a root cause. It cannot be verified by the person who recorded it (the operator); the Manager can |
| [ ] B7 | Operator | Try to verify the same incident | Refused: a second person is needed |

## Part C: the trust rules (about 10 minutes)

| | Who | Do | Expect |
|---|---|---|---|
| [ ] C1 | Operator | Row menu, **Add a past outage**: went down **8 hours ago**, came back **7 hours ago**, cause Grid outage. The outage from Part B is later and stays as it is. | Accepted; it says a supervisor must approve it (more than 6 hours old). It does not count yet. |
| [ ] C2 | Operator | Try to approve it | Not possible: the operator cannot approve |
| [ ] C3 | Manager | Approvals: one item, "Past outage". Approve it. | Both the DOWN and the UP count; its incident is opened and restored; no site-down email is sent for it |
| [ ] C4 | Operator | **Mark pending** | Amber PENDING; not DOWN; no incident, no email; the figures count it as UP |
| [ ] C5 | Operator | Try **Mark DOWN** while pending | Refused: confirm or clear the pending entry first |
| [ ] C6 | Operator | **Confirm DOWN** with a cause, then **Mark UP** | DOWN from the moment it was first marked pending, incident opens; then UP |
| [ ] C7 | Manager | Performance, Past reports, range **Today** | Hourly charts; the downtime matches what you entered (Part B, the past outage, C6) |
| [ ] C8 | Manager | Void the past outage's UP from the site's change list | Both halves are voided; the outage is gone from the figures |
| [ ] C9 | Manager | Try to change the administrator's password or reset their two-step sign-in (Users, open the administrator) | Refused: only an administrator can change this person |
| [ ] C10 | Admin | Audit log | The users, site creation, entries, the past outage and the approval are all listed with who did them |

## Part D: low fuel (check later, no waiting)

| | Who | Do | Expect |
|---|---|---|---|
| [ ] D1 | Operator | After B4, add a tank reading of 700 L (below the 800 L threshold) | A low-fuel email arrives within a few minutes and says the figure is an estimate |

## When it is done

- If every box is ticked, the registry, the roles and the NOC Manager's rights work on the live system.
- Run the wipe from `docs/NOC_HANDOVER.md` to remove the test site and the two test accounts, then invite the real NOC Manager.
- Anything that failed: note the step number and what you saw, with the time, and send it with the Email log or audit entry if it involved an email.
