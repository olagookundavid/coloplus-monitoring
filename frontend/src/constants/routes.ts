export const ROUTES = {
  LOGIN: '/login',
  FORGOT_PASSWORD: '/forgot-password',
  RESET_PASSWORD: '/reset-password',
  ACCEPT_INVITE: '/accept-invite',
  MFA_SETUP: '/mfa-setup',
  // ROUTES.HOME is also the customer portal's landing page (Overview) —
  // no separate CUSTOMER_OVERVIEW constant, to avoid two names drifting
  // apart for the same path.
  HOME: '/',
  // The Uptime Registry is every role's landing page (it is what the product
  // is for). It lives at its own path, not at HOME, because HOME is already
  // the customer portal's Overview, which stays reachable unchanged until the
  // consolidation pass.
  UPTIME_REGISTRY: '/registry',
  UPTIME_REGISTRY_SITE_PATTERN: '/registry/:siteId',
  // Diesel across every site a person can see (DECISIONS 100), built from the
  // registry board; in the registry's route group, gated on fuel.read.
  FUEL: '/fuel',
  // The hubs the consolidated sidebars point at. Every older path still opens
  // (it renders the hub with that tab open), so bookmarks and emailed links work.
  PERFORMANCE: '/performance',
  CUSTOMER_REQUESTS: '/requests',
  CUSTOMER_SITES: '/sites',
  CUSTOMER_TICKETS: '/support-tickets',
  CUSTOMER_REPORTS: '/reports',
  // "/incidents" is already OPS_INCIDENTS (the reporter's own page) below --
  // this one is the customer's published-incident register, a different portal.
  CUSTOMER_INCIDENTS: '/incident-register',
  CUSTOMER_DISPUTES: '/disputes',
  CUSTOMER_ACCEPTANCE: '/acceptance',
  SITE_DETAIL_PATTERN: '/sites/:id',
  SITE_ACCEPTANCE_PATTERN: '/sites/:id/acceptance',
  TICKET_DETAIL_PATTERN: '/support-tickets/:id',
  INCIDENT_DETAIL_PATTERN: '/incident-register/:id',
  // These names stay OPS_* (the Coloplus-staff portal they belong to,
  // pages/ops/) even though their URLs carry no "/ops" prefix -- the portal
  // split is an internal/file-structure concern, not something the URL bar
  // should reveal. Access is controlled by RequireRole's permission checks
  // in App.tsx, not by the shape of the path.
  OPS_OVERVIEW: '/overview',
  OPS_USERS: '/users',
  OPS_SITES: '/site-directory',
  OPS_SITE_ASSIGNMENTS: '/site-assignments',
  OPS_APPROVALS: '/approvals',
  OPS_AUDIT_LOG: '/audit-log',
  OPS_EMAIL_LOG: '/email-log',
  OPS_SETTINGS: '/settings',
  OPS_PERIODS: '/periods',
  OPS_MAINTENANCE: '/maintenance',
  OPS_ISSUED_EXPORTS: '/issued-exports',
  OPS_AUDITOR_OVERVIEW: '/auditor-overview',
  OPS_CALCULATION_RUNS: '/calculation-runs',
  CALCULATION_RUN_DETAIL_PATTERN: '/calculation-runs/:id',
  OPS_REPORTER_OVERVIEW: '/reporting',
  OPS_MY_SITES: '/my-sites',
  OPS_DAILY_REPORTS: '/daily-reports',
  OPS_INCIDENTS: '/incidents',
  OPS_CORRECTIONS: '/corrections',
  // The supervisor portal. OPS_OVERVIEW/OPS_INCIDENTS above are already taken
  // by admin/reporter, so these get their own slugs even though they're
  // conceptually "overview"/"incidents" for a third ops role.
  OPS_SUPERVISOR_OVERVIEW: '/supervision',
  OPS_SUPERVISOR_SITES: '/site-oversight',
  OPS_SUPERVISOR_INCIDENTS: '/incident-management',
  OPS_SUPERVISOR_DISPUTES: '/dispute-management',
  OPS_SUPERVISOR_TICKETS: '/ticket-management',
  // Disputes and tickets as one section for the staff who work them.
  OPS_CUSTOMER_REQUESTS: '/customer-requests',
  // The Exports tab's "Preview & download PDF" opens this on its own, outside
  // every portal layout: no sidebar, topbar or hub tab bar, so printing it
  // never leaks the dashboard chrome. Shared by both portals, like /registry.
  EXPORT_PRINT_PATTERN: '/exports/print/:kind',
} as const

/** The old site address; it redirects to the site's page (registrySitePath). */
export function siteDetailPath(id: string): string {
  return `/sites/${id}`
}

export function ticketDetailPath(id: string): string {
  return `/support-tickets/${id}`
}

export function incidentDetailPath(id: string): string {
  return `/incident-register/${id}`
}

export function calculationRunDetailPath(id: string): string {
  return `/calculation-runs/${id}`
}

export function registrySitePath(siteId: string): string {
  return `/registry/${siteId}`
}

/** `/exports/print/:kind`, plus whichever of these params the kind needs
    (region/period for daily summaries, from/to for the incident register,
    month/region for monthly performance, weekStart/region for weekly
    exceptions, none for the commissioning backlog) -- blank or absent values
    are left out of the query string rather than sent as "". */
export function exportPrintPath(
  kind: string,
  params: Record<string, string | undefined> = {}
): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value) query.set(key, value)
  }
  const qs = query.toString()
  return `/exports/print/${kind}${qs ? `?${qs}` : ''}`
}
