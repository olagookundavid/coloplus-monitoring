import { getApi } from './api'
import { mapAxiosError } from './auth'
import { downloadCsv } from '../utils/csv'
import type { BreakdownEvery } from '../types'

export interface ExportDateRange {
  from: string
  to: string
  region?: string
  siteId?: string
  /** Several sites at once; sent only to the daily summaries export. */
  siteIds?: string[]
}

async function downloadExport(
  path: string,
  filename: string,
  params: Record<string, string | undefined>
) {
  try {
    const { data } = await getApi().get<string>(path, { params, responseType: 'text' })
    downloadCsv(filename, data)
  } catch (error) {
    throw mapAxiosError(error, 'Could not generate this export.')
  }
}

export function downloadDailySummariesCsv(range: ExportDateRange): Promise<void> {
  return downloadExport('/exports/daily-summaries.csv', 'coloplus-daily-summaries.csv', {
    from: range.from,
    to: range.to,
    region: range.region,
    site_id: range.siteId,
    site_ids: range.siteIds?.length ? range.siteIds.join(',') : undefined,
  })
}

/** One row per site and hour from the uptime registry; at most 31 days. */
export function downloadHourlyUptimeCsv(range: ExportDateRange): Promise<void> {
  return downloadExport('/exports/hourly-uptime.csv', 'coloplus-hourly-uptime.csv', {
    from: range.from,
    to: range.to,
    region: range.region,
    site_id: range.siteId,
    site_ids: range.siteIds?.length ? range.siteIds.join(',') : undefined,
  })
}

export function downloadIncidentRegisterCsv(range: ExportDateRange): Promise<void> {
  return downloadExport('/exports/incidents.csv', 'coloplus-incident-register.csv', {
    from: range.from,
    to: range.to,
    region: range.region,
    site_id: range.siteId,
  })
}

export interface MonthlyPerformanceParams {
  /** "YYYY-MM" */
  month: string
  region?: string
}

export function downloadMonthlyPerformanceCsv(params: MonthlyPerformanceParams): Promise<void> {
  return downloadExport(
    '/exports/monthly-performance.csv',
    `coloplus-monthly-performance_${params.month}.csv`,
    { month: params.month, region: params.region }
  )
}

export interface WeeklyExceptionsParams {
  /** "YYYY-MM-DD", must be a Monday -- callers snap to one with mondayOf(). */
  weekStart: string
  region?: string
}

export function downloadWeeklyExceptionsCsv(params: WeeklyExceptionsParams): Promise<void> {
  return downloadExport(
    '/exports/weekly-exceptions.csv',
    `coloplus-weekly-exceptions_${params.weekStart}.csv`,
    { week_start: params.weekStart, region: params.region }
  )
}

export interface PowerBreakdownCsvParams {
  siteId: string
  from: string
  to: string
  every?: BreakdownEvery
}

/** The power consumption report as a CSV: one row per line plus a total row. */
export function downloadPowerBreakdownCsv(params: PowerBreakdownCsvParams): Promise<void> {
  return downloadExport(
    '/exports/power-breakdown.csv',
    `coloplus-power-breakdown_${params.siteId}_${params.from}_${params.to}.csv`,
    { site_id: params.siteId, from: params.from, to: params.to, every: params.every }
  )
}

export interface CommissioningBacklogParams {
  region?: string
}

export function downloadCommissioningBacklogCsv(
  params: CommissioningBacklogParams = {}
): Promise<void> {
  return downloadExport(
    '/exports/commissioning-backlog.csv',
    'coloplus-commissioning-backlog.csv',
    { region: params.region }
  )
}
