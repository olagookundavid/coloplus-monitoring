import { Suspense } from 'react'
import { Route, Routes } from 'react-router-dom'

// Direct import, not the top-level `./components` barrel: that barrel
// re-exports components/dashboard (Recharts, TanStack Table), and App.tsx
// is eager — importing anything through it would pull those into the main
// bundle instead of the lazy customer-portal chunk.
import { ErrorBoundary } from './components/ErrorBoundary'
import { PublicOnlyRoute, RequireAuth, RequireMfaSetup, RequireRole } from './components/auth'
import { MainLoader } from './components/ui'
import { ROUTES } from './constants'
import { NotFound } from './pages'
import { AcceptInvite, ForgotPassword, Login, MfaSetup, ResetPassword } from './pages/auth'
import { lazyNamed } from './utils'

// This codebase's pages use named exports; pages/customer/ and pages/ops/
// are the lazy route groups (frontend/CLAUDE.md §9 — pages/auth/ is the
// eager "landing" group).
// The Uptime Registry is one page for every role (it is the landing page), so
// it gets its own lazy group; RegistryLayout picks the customer or staff shell.
const RegistryLayout = lazyNamed(() => import('./pages/registry/RegistryLayout'), 'RegistryLayout')
const UptimeRegistry = lazyNamed(() => import('./pages/registry/UptimeRegistry'), 'UptimeRegistry')
// A site's own report page, opened from the board (a full page, not a panel).
const SiteReport = lazyNamed(() => import('./pages/registry/SiteReport'), 'SiteReport')
const SiteAddressRedirect = lazyNamed(
  () => import('./pages/registry/SiteReport'),
  'SiteAddressRedirect'
)
const SiteAcceptanceRedirect = lazyNamed(
  () => import('./pages/registry/SiteReport'),
  'SiteAcceptanceRedirect'
)
// Performance is one address for every role; the page picks the customer's or
// the staff's tabs from what the person holds.
const Performance = lazyNamed(() => import('./pages/registry/Performance'), 'Performance')
// Diesel across every site (DECISIONS 100): estimates, low tanks, record a delivery.
const Diesel = lazyNamed(() => import('./pages/registry/Diesel'), 'Diesel')

// The customer portal is three places now: the registry, Performance (overview,
// sites, reports, incident register) and Requests (disputes, tickets,
// acceptance). The pages they hold are still the pages they were; every old
// path opens the hub with that tab.
const CustomerLayout = lazyNamed(() => import('./pages/customer/CustomerLayout'), 'CustomerLayout')
const CustomerPerformance = lazyNamed(
  () => import('./pages/customer/CustomerPerformance'),
  'CustomerPerformance'
)
const Requests = lazyNamed(() => import('./pages/customer/Requests'), 'Requests')
// The Exports tab's PDF preview, for both portals, is its own route with no
// portal layout at all -- see ROUTES.EXPORT_PRINT_PATTERN below.
const ExportPrintView = lazyNamed(
  () => import('./pages/exports/ExportPrintView'),
  'ExportPrintView'
)

const OpsLayout = lazyNamed(() => import('./pages/ops/OpsLayout'), 'OpsLayout')
const OpsUsers = lazyNamed(() => import('./pages/ops/Users'), 'Users')
const OpsApprovals = lazyNamed(() => import('./pages/ops/Approvals'), 'Approvals')
const OpsAuditLog = lazyNamed(() => import('./pages/ops/AuditLog'), 'AuditLog')
// The staff hubs: Sites, Settings, Customer requests and Performance each hold
// the pages that used to have a sidebar entry of their own.
const SitesHub = lazyNamed(() => import('./pages/ops/SitesHub'), 'SitesHub')
const SettingsHub = lazyNamed(() => import('./pages/ops/SettingsHub'), 'SettingsHub')
const CustomerRequests = lazyNamed(() => import('./pages/ops/CustomerRequests'), 'CustomerRequests')
const StaffPerformance = lazyNamed(() => import('./pages/ops/Performance'), 'StaffPerformance')
// Maintenance stays a page of its own too: a field reporter reaches it from the
// site panel without holding anything the Performance hub asks for.
const Maintenance = lazyNamed(() => import('./pages/ops/Maintenance'), 'Maintenance')
const ReporterOverview = lazyNamed(() => import('./pages/ops/ReporterOverview'), 'ReporterOverview')
const MySites = lazyNamed(() => import('./pages/ops/MySites'), 'MySites')
const DailyReports = lazyNamed(() => import('./pages/ops/DailyReports'), 'DailyReports')
const ReporterIncidents = lazyNamed(
  () => import('./pages/ops/ReporterIncidents'),
  'ReporterIncidents'
)
const Corrections = lazyNamed(() => import('./pages/ops/Corrections'), 'Corrections')

export function App() {
  return (
    <ErrorBoundary>
      <Routes>
        <Route
          path={ROUTES.LOGIN}
          element={
            <PublicOnlyRoute>
              <Login />
            </PublicOnlyRoute>
          }
        />
        <Route
          path={ROUTES.FORGOT_PASSWORD}
          element={
            <PublicOnlyRoute>
              <ForgotPassword />
            </PublicOnlyRoute>
          }
        />
        <Route path={ROUTES.ACCEPT_INVITE} element={<AcceptInvite />} />
        <Route path={ROUTES.RESET_PASSWORD} element={<ResetPassword />} />
        <Route
          path={ROUTES.MFA_SETUP}
          element={
            <RequireMfaSetup>
              <MfaSetup />
            </RequireMfaSetup>
          }
        />

        {/* registry.read is held by every role. The route picks the customer
            or staff shell from what the person holds (RegistryLayout), and
            the page renders on the fields the backend returns, so one block
            serves all six roles. */}
        <Route
          element={
            <RequireAuth>
              <RequireRole permission="registry.read">
                <Suspense fallback={<MainLoader />}>
                  <RegistryLayout />
                </Suspense>
              </RequireRole>
            </RequireAuth>
          }
        >
          <Route path={ROUTES.UPTIME_REGISTRY} element={<UptimeRegistry />} />
          <Route path={ROUTES.UPTIME_REGISTRY_SITE_PATTERN} element={<SiteReport />} />
          {/* The old site address, used by emails and bookmarks, opens the site page. */}
          <Route path={ROUTES.SITE_DETAIL_PATTERN} element={<SiteAddressRedirect />} />
          <Route path={ROUTES.SITE_ACCEPTANCE_PATTERN} element={<SiteAcceptanceRedirect />} />
          <Route path={ROUTES.PERFORMANCE} element={<Performance />} />
          <Route
            path={ROUTES.FUEL}
            element={
              <RequireRole permission="fuel.read">
                <Diesel />
              </RequireRole>
            }
          />
        </Route>

        {/* published.read is the door key the customer role holds -- the one
            permission unique to it among everyone not already routed to
            /ops/* by landingRouteFor. The actions (raise/comment/withdraw a
            dispute, inspect/accept/reject acceptance) are gated per-button
            inside Disputes/Acceptance, same pattern as Approvals.tsx. */}
        <Route
          element={
            <RequireAuth>
              <RequireRole permission="published.read">
                <Suspense fallback={<MainLoader />}>
                  <CustomerLayout />
                </Suspense>
              </RequireRole>
            </RequireAuth>
          }
        >
          {/* Each of these paths is a tab of a hub: the tab named by the path is
              the one that opens, and a path with an id opens that record. */}
          <Route path={ROUTES.HOME} element={<CustomerPerformance />} />
          <Route path={ROUTES.CUSTOMER_SITES} element={<CustomerPerformance />} />
          <Route path={ROUTES.CUSTOMER_INCIDENTS} element={<CustomerPerformance />} />
          <Route path={ROUTES.INCIDENT_DETAIL_PATTERN} element={<CustomerPerformance />} />
          <Route path={ROUTES.CUSTOMER_REPORTS} element={<CustomerPerformance />} />
          <Route path={ROUTES.CUSTOMER_REQUESTS} element={<Requests />} />
          <Route path={ROUTES.CUSTOMER_DISPUTES} element={<Requests />} />
          <Route path={ROUTES.CUSTOMER_ACCEPTANCE} element={<Requests />} />
          <Route path={ROUTES.CUSTOMER_TICKETS} element={<Requests />} />
          <Route path={ROUTES.TICKET_DETAIL_PATTERN} element={<Requests />} />
        </Route>

        {/* roles.manage marks the administrator: the overview, Settings and the
            stored calculation runs are theirs alone. The NOC Manager holds
            users.manage but not roles.manage, so it is not let in here. */}
        <Route
          element={
            <RequireAuth>
              <RequireRole permission="roles.manage">
                <Suspense fallback={<MainLoader />}>
                  <OpsLayout />
                </Suspense>
              </RequireRole>
            </RequireAuth>
          }
        >
          <Route path={ROUTES.OPS_OVERVIEW} element={<StaffPerformance />} />
          <Route path={ROUTES.OPS_SETTINGS} element={<SettingsHub />} />
          {/* Gated on roles.manage like the rest of this block, not a new
              exports.create block: the backend's real check for
              /calculation-runs is exports.create AND Actor.AllSites AND NOT
              published.read, and only admin currently holds AllSites, so
              roles.manage is the permission that actually matches who can
              use this page today (see opsNav.ts for the same note). */}
          <Route path={ROUTES.OPS_CALCULATION_RUNS} element={<StaffPerformance />} />
          <Route path={ROUTES.CALCULATION_RUN_DETAIL_PATTERN} element={<StaffPerformance />} />
        </Route>

        {/* People and sites: users.manage, held by the administrator and the NOC
            Manager. What a NOC Manager may do to whom is decided by the server. */}
        <Route
          element={
            <RequireAuth>
              <RequireRole permission="users.manage">
                <Suspense fallback={<MainLoader />}>
                  <OpsLayout />
                </Suspense>
              </RequireRole>
            </RequireAuth>
          }
        >
          <Route path={ROUTES.OPS_USERS} element={<OpsUsers />} />
          <Route path={ROUTES.OPS_SITE_ASSIGNMENTS} element={<SitesHub />} />
        </Route>

        {/* A separate block, not folded into the one above: auditor (sites.read,
            no users.manage) reads the site directory too, read-only (Sites.tsx
            guards every write control on sites.manage internally). */}
        <Route
          element={
            <RequireAuth>
              <RequireRole permission={['users.manage', 'sites.read']}>
                <Suspense fallback={<MainLoader />}>
                  <OpsLayout />
                </Suspense>
              </RequireRole>
            </RequireAuth>
          }
        >
          <Route path={ROUTES.OPS_SITES} element={<SitesHub />} />
        </Route>

        {/* A separate block, not folded into the one above: Approvals is the
            one ops page a supervisor (reports.review) and an
            auditor (reports.read, neither) must reach too, alongside an admin
            viewing read-only. Users and site assignments are the users.manage
            block above. */}
        <Route
          element={
            <RequireAuth>
              <RequireRole permission={['users.manage', 'reports.review', 'reports.read']}>
                <Suspense fallback={<MainLoader />}>
                  <OpsLayout />
                </Suspense>
              </RequireRole>
            </RequireAuth>
          }
        >
          <Route path={ROUTES.OPS_APPROVALS} element={<OpsApprovals />} />
        </Route>

        {/* periods.manage is admin-only today, like users.manage, but kept
            as its own block for the same reason as audit.read/
            notifications.read below: it's the permission that actually
            controls this data, not guaranteed to stay bundled with
            users.manage forever. */}
        <Route
          element={
            <RequireAuth>
              <RequireRole permission="periods.manage">
                <Suspense fallback={<MainLoader />}>
                  <OpsLayout />
                </Suspense>
              </RequireRole>
            </RequireAuth>
          }
        >
          <Route path={ROUTES.OPS_PERIODS} element={<SettingsHub />} />
        </Route>

        {/* Another separate block: audit.read is the permission that
            actually controls this data, held by admin today but not
            necessarily bundled with users.manage forever -- the PRD's
            read-only "management/auditor" role now holds audit.read alone,
            and gets its own Overview page bundled into this same block
            (same one-permission-one-block pattern as the reporter/
            supervisor blocks below carrying several routes each). */}
        <Route
          element={
            <RequireAuth>
              <RequireRole permission="audit.read">
                <Suspense fallback={<MainLoader />}>
                  <OpsLayout />
                </Suspense>
              </RequireRole>
            </RequireAuth>
          }
        >
          <Route path={ROUTES.OPS_AUDIT_LOG} element={<OpsAuditLog />} />
          <Route path={ROUTES.OPS_AUDITOR_OVERVIEW} element={<StaffPerformance />} />
        </Route>

        {/* notifications.read is its own permission too, admin-only today
            via the same migration that grants audit.read -- own block
            rather than widening the audit.read list, same reasoning as
            above: the two aren't guaranteed to stay bundled. */}
        <Route
          element={
            <RequireAuth>
              <RequireRole permission="notifications.read">
                <Suspense fallback={<MainLoader />}>
                  <OpsLayout />
                </Suspense>
              </RequireRole>
            </RequireAuth>
          }
        >
          <Route path={ROUTES.OPS_EMAIL_LOG} element={<SettingsHub />} />
        </Route>

        {/* A fifth, separate block: reports.create is the field reporter's
            own permission, held by no other ops role (App.tsx's existing
            pattern -- Approvals and Audit log each get their own block
            rather than widening an existing permission list). */}
        <Route
          element={
            <RequireAuth>
              <RequireRole permission="reports.create">
                <Suspense fallback={<MainLoader />}>
                  <OpsLayout />
                </Suspense>
              </RequireRole>
            </RequireAuth>
          }
        >
          <Route path={ROUTES.OPS_REPORTER_OVERVIEW} element={<ReporterOverview />} />
          <Route path={ROUTES.OPS_MY_SITES} element={<MySites />} />
          <Route path={ROUTES.OPS_DAILY_REPORTS} element={<DailyReports />} />
          <Route path={ROUTES.OPS_INCIDENTS} element={<ReporterIncidents />} />
          <Route path={ROUTES.OPS_CORRECTIONS} element={<Corrections />} />
        </Route>

        {/* A sixth, separate block: the operations supervisor portal.
            reports.review is the door key (same reasoning as the Approvals
            block above) -- it's the one permission this codebase already
            uses to mean "supervisor-flavored actor," and admin explicitly
            does not hold it (Decision 025), so this cleanly excludes admin
            from a near-duplicate nav group. Finer actions inside Incidents
            (assign/transition/publish) still check incidents.manage. */}
        <Route
          element={
            <RequireAuth>
              <RequireRole permission="reports.review">
                <Suspense fallback={<MainLoader />}>
                  <OpsLayout />
                </Suspense>
              </RequireRole>
            </RequireAuth>
          }
        >
          <Route path={ROUTES.OPS_SUPERVISOR_OVERVIEW} element={<StaffPerformance />} />
          <Route path={ROUTES.OPS_SUPERVISOR_SITES} element={<StaffPerformance />} />
          <Route path={ROUTES.OPS_SUPERVISOR_INCIDENTS} element={<StaffPerformance />} />
        </Route>

        {/* Customer requests: disputes and tickets as two tabs, for the people who
            work them (a supervisor) and the administrator who reads them. Its own
            block because neither permission alone covers both, and the customer
            roles hold disputes.read and tickets.read too and must not get in. The
            old supervisor paths open the right tab. */}
        <Route
          element={
            <RequireAuth>
              <RequireRole permission={['reports.review', 'users.manage']}>
                <Suspense fallback={<MainLoader />}>
                  <OpsLayout />
                </Suspense>
              </RequireRole>
            </RequireAuth>
          }
        >
          <Route path={ROUTES.OPS_CUSTOMER_REQUESTS} element={<CustomerRequests />} />
          <Route path={ROUTES.OPS_SUPERVISOR_DISPUTES} element={<CustomerRequests />} />
          <Route path={ROUTES.OPS_SUPERVISOR_TICKETS} element={<CustomerRequests />} />
        </Route>

        {/* A seventh, separate block: maintenance.request is held by all
            three ops roles (admin, supervisor, reporter) -- the one
            permission that exactly matches "everyone who can at least
            request a maintenance window," distinct from every existing
            list above. maintenance.read (auditor) is widened in here too,
            read-only: Maintenance.tsx guards the "Request maintenance"
            button on maintenance.request internally, and approve/reject/
            cancel are already gated per-row on maintenance.approve or being
            the requester. */}
        <Route
          element={
            <RequireAuth>
              <RequireRole permission={['maintenance.request', 'maintenance.read']}>
                <Suspense fallback={<MainLoader />}>
                  <OpsLayout />
                </Suspense>
              </RequireRole>
            </RequireAuth>
          }
        >
          <Route path={ROUTES.OPS_MAINTENANCE} element={<Maintenance />} />
        </Route>

        {/* An eighth, separate block: exports.create is held by admin and
            supervisor alike (and by both customer roles, who never reach the
            ops portal at all) -- the real permission the backend checks for
            /exports/issued. Who actually sees in it (own exports vs
            everyone's) is decided server-side by audit.read, not by
            anything this route checks. */}
        <Route
          element={
            <RequireAuth>
              <RequireRole permission="exports.create">
                <Suspense fallback={<MainLoader />}>
                  <OpsLayout />
                </Suspense>
              </RequireRole>
            </RequireAuth>
          }
        >
          <Route path={ROUTES.OPS_ISSUED_EXPORTS} element={<StaffPerformance />} />
        </Route>

        {/* The Exports tab's "Preview & download PDF", for both portals
            (DECISIONS 096): its own page, outside CustomerLayout/OpsLayout,
            so it carries no sidebar, topbar or hub tab bar to leak into a
            print. exports.create is the staff Exports tab's own permission;
            published.read lets the customer Reports tab's cards reach it too. */}
        <Route
          path={ROUTES.EXPORT_PRINT_PATTERN}
          element={
            <RequireAuth>
              <RequireRole permission={['exports.create', 'published.read']}>
                <Suspense fallback={<MainLoader />}>
                  <ExportPrintView />
                </Suspense>
              </RequireRole>
            </RequireAuth>
          }
        />

        <Route path="*" element={<NotFound />} />
      </Routes>
    </ErrorBoundary>
  )
}
