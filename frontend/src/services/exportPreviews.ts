import { getApi } from './api'
import { mapAxiosError } from './auth'
import type { MonthlyPerformanceParams, WeeklyExceptionsParams } from './exports'
import type {
  MonthlyPerformancePreview,
  MonthlyPerformancePreviewSite,
  WeeklyExceptionsPreview,
  WeeklyExceptionsPreviewSite,
  OpsHealthActorCount,
  OpsHealthApprovals,
  OpsHealthFuelSite,
  OpsHealthSite,
  OperationsHealthPreview,
} from '../types'

interface PerformancePreviewSiteDTO {
  site_id: string
  site_name: string
  region: string
  availability_percent: number | null
  incidents_started: number
  generator_hours: number
  sla_target_percent?: number
  sla_status?: string
  below_target: boolean
  power_mode_minutes?: Record<string, number>
}

interface PerformancePreviewResponseDTO {
  month: string
  from: string
  to: string
  region?: string
  timezone: string
  generated_at: string
  sites_assessed: number
  average_availability_percent: number | null
  sites_below_target: number
  incidents_started: number
  sites: PerformancePreviewSiteDTO[]
}

function mapPerformanceSite(site: PerformancePreviewSiteDTO): MonthlyPerformancePreviewSite {
  return {
    siteId: site.site_id,
    siteName: site.site_name,
    region: site.region,
    availabilityPercent: site.availability_percent,
    incidentsStarted: site.incidents_started,
    generatorHours: site.generator_hours,
    slaTargetPercent: site.sla_target_percent,
    slaStatus: site.sla_status as MonthlyPerformancePreviewSite['slaStatus'],
    belowTarget: site.below_target,
    powerModeMinutes: site.power_mode_minutes,
  }
}

/** The monthly performance pack as JSON, for the Exports tab's PDF preview.
    Not an export: see PreviewMonthlyPerformance on the backend (DECISIONS 095). */
export async function fetchMonthlyPerformancePreview(
  params: MonthlyPerformanceParams
): Promise<MonthlyPerformancePreview> {
  try {
    const { data } = await getApi().get<PerformancePreviewResponseDTO>(
      '/exports/monthly-performance/preview',
      { params: { month: params.month, region: params.region } }
    )
    return {
      month: data.month,
      from: data.from,
      to: data.to,
      region: data.region,
      timezone: data.timezone,
      generatedAt: data.generated_at,
      sitesAssessed: data.sites_assessed,
      averageAvailabilityPercent: data.average_availability_percent,
      sitesBelowTarget: data.sites_below_target,
      incidentsStarted: data.incidents_started,
      sites: data.sites.map(mapPerformanceSite),
    }
  } catch (error) {
    throw mapAxiosError(error, 'Could not load the monthly performance preview.')
  }
}

interface ExceptionPreviewSiteDTO {
  site_id: string
  site_name: string
  region: string
  outage_minutes: number
  days_without_report: number
  open_incidents: number
  overdue_incidents: number
  open_disputes: number
  short_outages: number
  reasons: string[]
}

interface ExceptionPreviewResponseDTO {
  week_start: string
  from: string
  to: string
  region?: string
  timezone: string
  generated_at: string
  sites_in_view: number
  sites: ExceptionPreviewSiteDTO[]
}

function mapExceptionSite(site: ExceptionPreviewSiteDTO): WeeklyExceptionsPreviewSite {
  return {
    siteId: site.site_id,
    siteName: site.site_name,
    region: site.region,
    outageMinutes: site.outage_minutes,
    daysWithoutReport: site.days_without_report,
    openIncidents: site.open_incidents,
    overdueIncidents: site.overdue_incidents,
    openDisputes: site.open_disputes,
    shortOutages: site.short_outages,
    reasons: site.reasons,
  }
}

/** The weekly exception report as JSON, for the Exports tab's PDF preview.
    Not an export: see PreviewWeeklyExceptions on the backend (DECISIONS 095). */
export async function fetchWeeklyExceptionsPreview(
  params: WeeklyExceptionsParams
): Promise<WeeklyExceptionsPreview> {
  try {
    const { data } = await getApi().get<ExceptionPreviewResponseDTO>(
      '/exports/weekly-exceptions/preview',
      { params: { week_start: params.weekStart, region: params.region } }
    )
    return {
      weekStart: data.week_start,
      from: data.from,
      to: data.to,
      region: data.region,
      timezone: data.timezone,
      generatedAt: data.generated_at,
      sitesInView: data.sites_in_view,
      sites: data.sites.map(mapExceptionSite),
    }
  } catch (error) {
    throw mapAxiosError(error, 'Could not load the weekly exceptions preview.')
  }
}

export interface OperationsHealthParams {
  from: string
  to: string
  region?: string
}

interface OpsHealthSiteDTO {
  site_id: string
  site_name: string
  region: string
  state: string
  late_entries: number
  voids: number
  silent_gap_hours: number
  power_mode_minutes?: Record<string, number>
}

interface OpsHealthActorCountDTO {
  user_id: string
  user_name?: string
  count: number
}

interface OpsHealthApprovalsDTO {
  open_count: number
  oldest_open_hours: number
  has_decision_counts: boolean
  registry_approved?: number
  registry_rejected?: number
  maintenance_approved?: number
  maintenance_rejected?: number
}

interface OpsHealthFuelSiteDTO {
  site_id: string
  site_name: string
  deliveries: number
  mean_days_between?: number
}

interface OperationsHealthPreviewResponseDTO {
  from: string
  to: string
  region?: string
  generated_at: string
  sites: OpsHealthSiteDTO[]
  voids_by_user?: OpsHealthActorCountDTO[]
  approvals: OpsHealthApprovalsDTO
  fuel?: OpsHealthFuelSiteDTO[]
}

function mapOpsHealthSite(site: OpsHealthSiteDTO): OpsHealthSite {
  return {
    siteId: site.site_id,
    siteName: site.site_name,
    region: site.region,
    state: site.state,
    lateEntries: site.late_entries,
    voids: site.voids,
    silentGapHours: site.silent_gap_hours,
    powerModeMinutes: site.power_mode_minutes,
  }
}

function mapOpsHealthActorCount(actor: OpsHealthActorCountDTO): OpsHealthActorCount {
  return { userId: actor.user_id, userName: actor.user_name, count: actor.count }
}

function mapOpsHealthApprovals(approvals: OpsHealthApprovalsDTO): OpsHealthApprovals {
  return {
    openCount: approvals.open_count,
    oldestOpenHours: approvals.oldest_open_hours,
    hasDecisionCounts: approvals.has_decision_counts,
    registryApproved: approvals.registry_approved,
    registryRejected: approvals.registry_rejected,
    maintenanceApproved: approvals.maintenance_approved,
    maintenanceRejected: approvals.maintenance_rejected,
  }
}

function mapOpsHealthFuelSite(site: OpsHealthFuelSiteDTO): OpsHealthFuelSite {
  return {
    siteId: site.site_id,
    siteName: site.site_name,
    deliveries: site.deliveries,
    meanDaysBetween: site.mean_days_between,
  }
}

/** The Operations health preview (DECISIONS 097): late and backdated registry
    entries, voids, silent gaps and power mode mix, the approvals queue and
    fuel delivery frequency. Staff only -- the backend refuses the customer
    role. No CSV export backs this preview. */
export async function fetchOperationsHealthPreview(
  params: OperationsHealthParams
): Promise<OperationsHealthPreview> {
  try {
    const { data } = await getApi().get<OperationsHealthPreviewResponseDTO>(
      '/exports/operations-health/preview',
      { params: { from: params.from, to: params.to, region: params.region } }
    )
    return {
      from: data.from,
      to: data.to,
      region: data.region,
      generatedAt: data.generated_at,
      sites: data.sites.map(mapOpsHealthSite),
      voidsByUser: data.voids_by_user?.map(mapOpsHealthActorCount),
      approvals: mapOpsHealthApprovals(data.approvals),
      fuel: data.fuel?.map(mapOpsHealthFuelSite),
    }
  } catch (error) {
    throw mapAxiosError(error, 'Could not load the operations health preview.')
  }
}
