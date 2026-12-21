# Handing Coloplus over to the NOC team

Who does what, and in what order, to go from an empty system to a NOC team using it. The NOC Manager adds the people and creates the sites; the administrator only starts the chain and stays in charge of roles and settings.

## The idea in one minute

- **Administrator** (one account): starts the system, invites the NOC Manager, and keeps the things only an administrator should touch: roles and what each can do, the list of downtime reasons, closed months, the email log.
- **NOC Manager**: adds every other person and creates every site. Stays on the sites they created or were given.
- **NOC Operators, Field Service Engineers, Head Ops, customer users**: invited by the NOC Manager and given the sites they work on.
- **The NOC Manager cannot make, change or reset an administrator**, or hand out a role that can manage people or roles. The server refuses it, whatever the screen shows.

## Before the hand-over (administrator, once)

1. **Run the rehearsal** in `docs/REGISTRY_MINI_TEST.md` with your own test accounts. It takes about 30 minutes and shows the whole flow works on the live system.
2. **Wipe the rehearsal data** so the NOC team starts clean. On the server:
   ```bash
   # from your laptop, in the repository
   scp deploy/wipe-data.sh deploy/wipe-data.sql <you>@<server>:~/scripts/
   ssh -t <you>@<server> 'chmod +x ~/scripts/wipe-data.sh && ~/scripts/wipe-data.sh your-admin@example.com'
   ```
   It takes a backup first, shows you what it will remove, and asks you to type `wipe coloplus`. It keeps your one administrator account, the roles and the downtime reasons list, and removes every other user, site, entry, incident, report and the audit log. Files stored in Cloudflare R2 (evidence, exports) are not touched.
3. **Sign in as the administrator** and check Settings, Roles and access: the NOC roles are there (NOC Manager, NOC Operators, Field Service Engineers, Head, Ops, Diesel Manager).

## Step 1: the administrator invites the NOC Manager

1. Users, then **Invite user**.
2. Full name, email address, **Role: NOC Manager**. Leave the sites empty: the NOC Manager creates their own.
3. They get an email with a link (valid 72 hours) to choose a password. If it expires, open the person and resend the invitation.
4. Two-step sign-in is required for the administrator only for now. The NOC Manager can turn it on themselves from their profile.

From here on the NOC Manager does the rest.

## Step 2: the NOC Manager creates the sites

Sites, then **New site**, or **Import CSV** for many at once (use the dry run first: it checks the file and changes nothing).

Required for a site: **Customer site code**, **Coloplus code**, **Name**, **State**, and **at least one power source** (Grid, Generator, Battery; the power sources chosen here are the choices later offered under "Change power mode"). Everything else can be filled in later.

A site you create is assigned to you automatically.

Then, for each site, open its Uptime Registry panel and set the **operating values**:

| Value | What it does |
|---|---|
| **Registry start date** | The first day counted. Set it to the day the site goes live in the portal; days before it are never counted. Until it is set, the site is not closed automatically each night. |
| **Fuel use (litres per running hour)** | Turns generator running time into a fuel estimate. |
| **Tank capacity** and **Low-fuel threshold** | The estimate is capped by the tank and the low-fuel email goes out at the threshold. |
| **kW ranges** | A minimum and maximum kW for each of the five fixed periods of the day (Overnight, Ramp-up, Peak, Traffic, Cooldown). **Required before a site can go live:** the site cannot be handed over for inspection or made active without all five. Once live, the system makes a reading every 15 minutes (the administrator can set it to every hour or once a day for the whole system, `POWER_INTERVAL`), and works out amps and kWh itself. The old voltage range is no longer needed. |

Then open **Who is emailed** (the site's row menu, or Sites then Edit): choose who is told when the site goes down, comes back up and runs low on fuel. The list only offers people who can see the site, so add the people first (step 3) and come back, or pick them after.

## Step 3: the NOC Manager adds the people

Users, then **Invite user**. Choose the role and the sites that person can see:

| Role | For | Sites |
|---|---|---|
| **NOC Operators** | Control-room staff who mark sites up or down, record fuel, report incidents | The sites they cover |
| **Field Service Engineers** | Same, and they also request planned maintenance | The sites they cover |
| **Head, Ops** | Reads everything on their sites and approves planned maintenance | The sites they oversee |
| **Diesel Manager** | Records diesel put into a tank, sets each site's low-diesel threshold, and is told when a tank is low | Every site (no assignment needed) |
| **Customer** | The customer's own people: they see approved figures, raise disputes and tickets, accept sites | Only their own sites |
| **NOC Manager** (another one) | A deputy | Add the sites for them, or let them create their own |

Rules that are the same for everyone:

- **Every person has their own account under their own name and email.** No shared logins.
- **Customer people** are always added by name and email. Nothing in the product is named after the customer's company.
- A person sees **only the sites they were given**. To change that later: Users, open the person, Edit sites. Sites, Assignments shows it site by site.
- Deactivate someone who leaves (Users, open the person); never delete.

Order that saves time: create the sites first, then invite the people with their sites chosen, then set Who is emailed.

## Day to day

- **Marking a site down or up:** Uptime Registry, the site's **Mark DOWN** or **Mark UP**. A site reads UP until someone records it down. Mark DOWN opens an incident and emails the site's recipients.
- **Not sure it is down yet:** **Mark pending**. The site is not DOWN and is not counted as an outage until someone presses **Confirm DOWN** (with the real cause) or **Mark UP**.
- **Generator or grid changed:** row menu, **Change power mode**.
- **A forgotten outage** (it is already over): row menu, **Add a past outage**, with when it went down, why, and when it came back. It fits in even when later outages are on record. If it began more than 6 hours ago it waits for the NOC Manager under **Approvals**, as one decision for both ends. The NOC Manager cannot approve their own. Voiding either end removes the whole outage.
- **Any other entry older than 6 hours** (a status or power change): an operator can enter it, but it waits for the NOC Manager to approve it under **Approvals**.
- **Planned maintenance:** a Field Service Engineer requests it, Head, Ops approves it. Nobody approves their own request.

## What stays with the administrator

Roles and permissions (Settings, Roles and access), the downtime reasons list, closed months and the email log, signing everyone out, and anything about the administrator account itself. If the NOC team needs a new kind of role (for example a regional lead), the administrator makes it there in a minute: name it, choose what it can do.

## If something is wrong

| What you see | What to do |
|---|---|
| "Only an administrator can change this person" | That account can manage people or roles; ask the administrator. |
| A person cannot see a site | Users, open the person, Edit sites. |
| An invite email did not arrive | Check spam, then resend the invitation. The Email log (administrator) shows whether it was sent or bounced. |
| A person locked out or lost their phone | Users, open the person, reset two-step sign-in (the administrator resets another administrator's). |
| A second NOC Manager cannot see the first one's sites | Expected: each NOC Manager sees their own and the sites they create. Assign the sites to them under Sites, Assignments. |
