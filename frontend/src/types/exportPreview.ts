// Mirrors dto.PerformancePreviewResponse / dto.ExceptionPreviewResponse /
// dto.OperationsHealthPreviewResponse (GET /exports/monthly-performance/preview,
// /exports/weekly-exceptions/preview, /exports/operations-health/preview).
// Read-only previews for the Exports tab's PDF view, not exports themselves:
// not entered in the issued-exports register, not audited (DECISIONS 095, 097).

/** The six report kinds the Exports tab's "Preview & download PDF" and the
    dedicated `/exports/print/:kind` route both know about (DECISIONS 096, 097).
    `operations_health` is staff only: it never appears on the customer's
    Reports tab and the backend refuses the customer role outright. */
export type ExportPreviewKind =
  | 'daily_summaries'
  | 'incident_register'
  | 'monthly_performance'
  | 'weekly_exceptions'
  | 'commissioning_backlog'
  | 'operations_health'

export interface MonthlyPerformancePreviewSite {
  siteId: string
  siteName: string
  region: string
  /** Null when the figure doesn't apply -- never a fabricated zero. */
  availabilityPercent: number | null
  incidentsStarted: number
  generatorHours: number
  /** Absent when no SLA target is set. */
  slaTargetPercent?: number
  slaStatus?: 'met' | 'at_risk' | 'missed'
  belowTarget: boolean
  /** Minutes run on each power mode in the month (grid, generator, battery),
      read from the registry. Absent when the site has no registry history
      in the month -- never a fabricated split. */
  powerModeMinutes?: Record<string, number>
}

export interface MonthlyPerformancePreview {
  /** "YYYY-MM" */
  month: string
  from: string
  to: string
  region?: string
  timezone: string
  generatedAt: string
  sitesAssessed: number
  averageAvailabilityPercent: number | null
  sitesBelowTarget: number
  incidentsStarted: number
  sites: MonthlyPerformancePreviewSite[]
}

export interface WeeklyExceptionsPreviewSite {
  siteId: string
  siteName: string
  region: string
  outageMinutes: number
  daysWithoutReport: number
  openIncidents: number
  overdueIncidents: number
  openDisputes: number
  /** Outages under 15 minutes in the week; three or more adds the
      "repeat_short_outages" reason -- a flapping site shows up even when its
      total downtime is small. */
  shortOutages: number
  reasons: string[]
}

export interface WeeklyExceptionsPreview {
  /** The Monday the week starts on, "YYYY-MM-DD". */
  weekStart: string
  from: string
  to: string
  region?: string
  timezone: string
  generatedAt: string
  sitesInView: number
  sites: WeeklyExceptionsPreviewSite[]
}

/** One site's registry-health figures in the Operations health preview
    (DECISIONS 097). Staff only. */
export interface OpsHealthSite {
  siteId: string
  siteName: string
  region: string
  state: string
  /** Active entries recorded more than the registry's backdating window
      after they happened. */
  lateEntries: number
  voids: number
  /** The longest stretch with no status entry at all -- a long one could
      just as well hide an unrecorded outage, not only a quiet site. */
  silentGapHours: number
  /** Absent when the site has no registry history in the period. */
  powerModeMinutes?: Record<string, number>
}

/** How many times one user did something (voided an entry, decided an
    approval), named for display. */
export interface OpsHealthActorCount {
  userId: string
  userName?: string
  count: number
}

/** The approvals inbox read two ways: open volume and ageing (always
    available), and decided counts in the period (only when the signed-in
    person also holds audit.read -- hasDecisionCounts says which; omitted,
    never zero-filled, when they do not, DECISIONS 097). */
export interface OpsHealthApprovals {
  openCount: number
  oldestOpenHours: number
  hasDecisionCounts: boolean
  registryApproved?: number
  registryRejected?: number
  maintenanceApproved?: number
  maintenanceRejected?: number
}

/** One site's delivery pattern in the period. */
export interface OpsHealthFuelSite {
  siteId: string
  siteName: string
  deliveries: number
  /** Absent with fewer than two deliveries: one delivery has no gap to measure. */
  meanDaysBetween?: number
}

/** The sixth preview pack (DECISIONS 097): the pasted analytics heuristics
    that fit none of the other five packs. No CSV export backs this one. */
export interface OperationsHealthPreview {
  from: string
  to: string
  region?: string
  generatedAt: string
  sites: OpsHealthSite[]
  /** Absent when the signed-in person holds no audit.read. */
  voidsByUser?: OpsHealthActorCount[]
  approvals: OpsHealthApprovals
  fuel?: OpsHealthFuelSite[]
}
