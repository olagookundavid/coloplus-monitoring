// Pure helpers that turn already-fetched report data into the short callout
// chips and donut/bar chart data used on Past reports and the Exports tab's
// PDF previews (DECISIONS 095; the mockup review: charts over text, no
// paragraphs, the common chart forms people already know). Every figure here
// reads data already on screen -- nothing is invented, and a figure that
// doesn't apply is left out, never guessed (frontend/CLAUDE.md §11).

import { ArrowTrendingDownIcon, ArrowTrendingUpIcon } from '@heroicons/react/24/outline'
import type { ComponentType, SVGProps } from 'react'

import type {
  Acceptance,
  AcceptanceStage,
  MonthlyPerformancePreview,
  OperationsHealthPreview,
  PortfolioOverview,
  PortfolioSite,
  RegistryDay,
  RegistryOutage,
  RegistryTopSite,
  ReporterIncident,
  WeeklyExceptionsPreview,
} from '../types'
import { acceptanceStageLabel } from './acceptanceStatus'
import { formatDateTimeWAT } from './datetime'
import type { CauseRow, DateRange } from './pastReports'
import { daysInRange } from './pastReports'
import { componentLabel, formatMinutesTotal, formatPercent, shiftDate } from './registryDisplay'

export type CalloutTone = 'success' | 'warning' | 'danger' | 'neutral' | 'info'

export interface ReportCallout {
  label: string
  value: string
  sub?: string
  tone?: CalloutTone
}

export interface DonutSlice {
  label: string
  value: number
  /** A CSS custom property from the brand theme, e.g. "--color-primary-600". */
  colorVar: string
}

export interface ReportBarItem {
  label: string
  value: number
}

/** Shaped exactly like StatCard's own `StatCardTrend` (components/dashboard/
    StatCard.tsx), kept structural rather than imported so this file -- pure
    data helpers -- never depends on a component. */
export interface ReportTrend {
  icon: ComponentType<SVGProps<SVGSVGElement>>
  label: string
  tone: 'positive' | 'caution'
}

const CATEGORY_COLORS = ['--color-primary-600', '--color-danger-600', '--color-warning-500']
const OTHER_COLOR = '--color-text-muted'
const MAX_DONUT_SLICES = 3

const POWER_MODE_LABELS: Record<string, string> = { grid: 'Grid', generator: 'Generator', battery: 'Battery' }
const POWER_MODE_COLORS: Record<string, string> = {
  grid: '--color-primary-600',
  generator: '--color-warning-500',
  battery: '--color-text-muted',
}

function lagosDateOf(iso: string): string {
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, v) => sum + v, 0) / values.length
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2 : (sorted[mid] ?? 0)
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const rank = (p / 100) * (sorted.length - 1)
  const lower = Math.floor(rank)
  const upper = Math.ceil(rank)
  const lowerValue = sorted[lower] ?? 0
  if (lower === upper) return lowerValue
  return lowerValue + ((sorted[upper] ?? 0) - lowerValue) * (rank - lower)
}

function minutesBetween(a: string, b: string): number {
  return (new Date(b).getTime() - new Date(a).getTime()) / 60_000
}

// ---- Comparison with a previous period --------------------------------------

/** The same number of days immediately before `from`, for a "vs the period
    before" comparison -- a week stays a week, a month-length range stays
    that long, whatever the range actually picked. */
export function previousRange(range: DateRange): DateRange {
  const days = daysInRange(range)
  const to = shiftDate(range.from, -1)
  return { from: shiftDate(to, -(days - 1)), to }
}

/** One calendar month before `month` (YYYY-MM). */
export function previousMonth(month: string): string {
  const parts = month.split('-')
  const year = Number(parts[0])
  const m = Number(parts[1])
  const date = new Date(Date.UTC(year, m - 2, 1))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

/** One week before a Monday week-start date -- stays a Monday. */
export function previousWeekStart(weekStart: string): string {
  return shiftDate(weekStart, -7)
}

/** A StatCard-ready trend from a current and a previous figure: `undefined`
    when either is missing or there is no base to compare against, so a
    card never shows an invented or nonsensical change (frontend/CLAUDE.md
    §11). The change shown is relative to the previous figure, whatever the
    metric -- the same convention for a count, a minute total or a percent. */
export function reportTrend(
  current: number | null | undefined,
  previous: number | null | undefined,
  opts: { higherIsBetter: boolean; label: string }
): ReportTrend | undefined {
  if (current === null || current === undefined) return undefined
  if (previous === null || previous === undefined || previous === 0) return undefined
  const change = Math.round(((current - previous) / Math.abs(previous)) * 100)
  if (!Number.isFinite(change) || change === 0) return undefined
  const up = change > 0
  return {
    icon: up ? ArrowTrendingUpIcon : ArrowTrendingDownIcon,
    label: `${up ? '+' : ''}${change}% ${opts.label}`,
    tone: up === opts.higherIsBetter ? 'positive' : 'caution',
  }
}

// ---- Past reports: single site -------------------------------------------

/** Outage causes as donut slices: the few biggest, and every other cause
    folded into one "Other causes" slice so a long tail never crowds the chart. */
export function causeDonutSlices(causes: CauseRow[]): DonutSlice[] {
  const top = causes.slice(0, MAX_DONUT_SLICES)
  const rest = causes.slice(MAX_DONUT_SLICES)
  const slices = top.map((c, i) => ({
    label: c.label,
    value: c.minutes,
    colorVar: CATEGORY_COLORS[i] ?? OTHER_COLOR,
  }))
  const restMinutes = rest.reduce((sum, c) => sum + c.minutes, 0)
  if (restMinutes > 0) slices.push({ label: 'Other causes', value: restMinutes, colorVar: OTHER_COLOR })
  return slices
}

/** One site's outages: the longest one and whether any is still open. */
export function singleSiteOutageCallouts(outages: RegistryOutage[]): ReportCallout[] {
  if (outages.length === 0) return []
  const items: ReportCallout[] = []
  const timed = outages.filter((o) => o.durationMinutes !== null)
  const longest = [...timed].sort((a, b) => (b.durationMinutes ?? 0) - (a.durationMinutes ?? 0))[0]
  if (longest) {
    const cause =
      longest.reason?.label ||
      (longest.reason?.component ? componentLabel(longest.reason.component) : 'Cause not recorded')
    items.push({
      label: 'Longest outage',
      value: formatMinutesTotal(longest.durationMinutes ?? 0),
      sub: `${formatDateTimeWAT(longest.startedAt)} · ${cause}`,
      tone: 'danger',
    })
  }
  const open = outages.filter((o) => o.restoredAt === null).length
  if (open > 0) {
    items.push({
      label: open === 1 ? 'Outage still open' : 'Outages still open',
      value: String(open),
      sub: 'Not yet restored',
      tone: 'warning',
    })
  }
  return items
}

/** Hours a site's voltage ran outside its configured range, and the worst
    reading; null when the site has no range set or stayed inside it. */
export function voltageExcursionCallout(
  days: RegistryDay[],
  range: { min: number; max: number } | null
): ReportCallout | null {
  if (!range) return null
  let hoursOutside = 0
  let worstReading: number | null = null
  let worstDeviation = 0
  for (const day of days) {
    for (const hour of day.hours) {
      const volts = hour.volts
      if (volts === undefined || volts === null) continue
      const deviation = volts < range.min ? range.min - volts : volts > range.max ? volts - range.max : 0
      if (deviation <= 0) continue
      hoursOutside += 1
      if (deviation > worstDeviation) {
        worstDeviation = deviation
        worstReading = volts
      }
    }
  }
  if (hoursOutside === 0 || worstReading === null) return null
  return {
    label: hoursOutside === 1 ? 'Hour outside the voltage range' : 'Hours outside the voltage range',
    value: String(hoursOutside),
    sub: `Worst reading ${worstReading.toFixed(1)} V (range ${range.min}-${range.max} V)`,
    tone: 'warning',
  }
}

// ---- Past reports: portfolio -----------------------------------------------

/** The top sites' share of a portfolio's downtime, as donut slices, plus
    every other site combined. Empty when there is nothing to show. */
export function downtimeConcentrationSlices(
  topSites: RegistryTopSite[],
  totalDowntimeMinutes: number | null
): DonutSlice[] {
  if (!totalDowntimeMinutes || totalDowntimeMinutes <= 0 || topSites.length === 0) return []
  const top = topSites.slice(0, MAX_DONUT_SLICES)
  const topMinutes = top.reduce((sum, s) => sum + s.downtimeMinutes, 0)
  const slices: DonutSlice[] = top.map((s, i) => ({
    label: s.siteName,
    value: s.downtimeMinutes,
    colorVar: CATEGORY_COLORS[i] ?? OTHER_COLOR,
  }))
  const rest = Math.max(0, totalDowntimeMinutes - topMinutes)
  if (rest > 0) slices.push({ label: 'Every other site', value: rest, colorVar: OTHER_COLOR })
  return slices
}

/** A portfolio's sites with the most downtime, as ranked bar items. */
export function topSitesBars(topSites: RegistryTopSite[], limit = 10): ReportBarItem[] {
  return topSites.slice(0, limit).map((s) => ({ label: s.siteName, value: s.downtimeMinutes }))
}

/** How concentrated a portfolio's downtime is, and the mean-time-to-restore
    recap, as chips. */
export function portfolioOutageCallouts(
  topSites: RegistryTopSite[],
  totalDowntimeMinutes: number | null,
  restore: { restored: number; open: number } | null,
  restoreMinutes: number | null
): ReportCallout[] {
  const items: ReportCallout[] = []
  if (topSites.length > 0 && totalDowntimeMinutes) {
    const top = topSites.slice(0, MAX_DONUT_SLICES)
    const topMinutes = top.reduce((sum, s) => sum + s.downtimeMinutes, 0)
    const share = (100 * topMinutes) / totalDowntimeMinutes
    items.push({
      label: `Top ${top.length} site${top.length === 1 ? '' : 's'}`,
      value: `${share.toFixed(0)}% of downtime`,
      sub: top.map((s) => s.siteName).join(', '),
      tone: 'warning',
    })
  }
  if (restore) {
    items.push({
      label: 'Mean time to restore',
      value: restoreMinutes === null ? '—' : formatMinutesTotal(restoreMinutes),
      sub:
        restore.open > 0
          ? `${restore.restored} restored, ${restore.open} still open`
          : `${restore.restored} restored`,
      tone: restore.open > 0 ? 'warning' : 'neutral',
    })
  }
  return items
}

// ---- Exports tab: daily summaries ------------------------------------------

const QUALITY_COLORS: Record<'good' | 'fair' | 'poor', string> = {
  good: '--color-primary-600',
  fair: '--color-warning-500',
  poor: '--color-danger-600',
}
const QUALITY_LABELS: Record<'good' | 'fair' | 'poor', string> = {
  good: 'Good data quality',
  fair: 'Fair data quality',
  poor: 'Poor data quality',
}

/** How many sites fall at each data-quality level, as donut slices. */
export function dataQualityDonutSlices(sites: PortfolioSite[]): DonutSlice[] {
  const counts: Record<'good' | 'fair' | 'poor', number> = { good: 0, fair: 0, poor: 0 }
  for (const site of sites) {
    if (site.dataQuality) counts[site.dataQuality.level] += 1
  }
  return (['good', 'fair', 'poor'] as const)
    .filter((level) => counts[level] > 0)
    .map((level) => ({ label: QUALITY_LABELS[level], value: counts[level], colorVar: QUALITY_COLORS[level] }))
}

/** The sites with the lowest reported availability, as ranked bar items --
    the PDF's replacement for a per-site detail table (DECISIONS 096): the
    worst few sites, not every site. */
export function dailySummariesAvailabilityBars(sites: PortfolioSite[], limit = 10): ReportBarItem[] {
  return sites
    .map((s) => ({ name: s.name, pct: s.summary?.reportedAvailabilityPct ?? null }))
    .filter((s): s is { name: string; pct: number } => s.pct !== null)
    .sort((a, b) => a.pct - b.pct)
    .slice(0, limit)
    .map((s) => ({ label: s.name, value: s.pct }))
}

/** The lowest-availability site and how many sites miss their SLA target. */
export function dailySummariesCallouts(overview: PortfolioOverview): ReportCallout[] {
  const items: ReportCallout[] = []
  const ranked = overview.sites
    .filter((s) => s.summary?.reportedAvailabilityPct !== null && s.summary?.reportedAvailabilityPct !== undefined)
    .sort((a, b) => (a.summary?.reportedAvailabilityPct ?? 0) - (b.summary?.reportedAvailabilityPct ?? 0))
  const lowest = ranked[0]
  if (lowest) {
    items.push({
      label: 'Lowest availability',
      value: formatPercent(lowest.summary?.reportedAvailabilityPct ?? null),
      sub: lowest.name,
      tone: 'warning',
    })
  }
  const belowTarget = overview.sites.filter((s) => s.sla && s.sla.status !== 'met').length
  if (belowTarget > 0) {
    items.push({
      label: belowTarget === 1 ? 'Site below SLA target' : 'Sites below SLA target',
      value: String(belowTarget),
      tone: 'danger',
    })
  }
  if (overview.siteDaysWithoutReport > 0) {
    items.push({
      label: 'Site-days without a report',
      value: String(overview.siteDaysWithoutReport),
      tone: 'neutral',
    })
  }
  return items
}

/** The gap, in percentage points, between counting planned maintenance as
    ordinary served time (raw) and excluding it from eligible time
    altogether (the reported, adjusted figure shown everywhere else).
    Mathematically always zero or positive for a site with both maintenance
    and an outage in the period: excluding maintenance can only lower the
    reported figure, never raise it. Sites with no gap are left out. */
export function rawVsAdjustedAvailabilityBars(sites: PortfolioSite[], limit = 10): ReportBarItem[] {
  return sites
    .map((s) => {
      const sum = s.summary
      if (!sum || sum.reportedAvailabilityPct === null) return null
      const rawEligible = sum.eligibleMinutes + sum.excludedMaintenanceMinutes
      if (rawEligible <= 0) return null
      const raw = (100 * (rawEligible - sum.outageMinutes)) / rawEligible
      const gap = Math.round((raw - sum.reportedAvailabilityPct) * 10) / 10
      return gap > 0 ? { label: s.name, value: gap } : null
    })
    .filter((row): row is ReportBarItem => row !== null)
    .sort((a, b) => b.value - a.value)
    .slice(0, limit)
}

/** The portfolio's outage minutes in the period, pooled by region. */
export function downtimeByRegionBars(sites: PortfolioSite[]): ReportBarItem[] {
  const totals = new Map<string, number>()
  for (const s of sites) {
    const minutes = s.summary?.outageMinutes ?? 0
    if (minutes <= 0) continue
    totals.set(s.region, (totals.get(s.region) ?? 0) + minutes)
  }
  return [...totals.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value)
}

/** The portfolio's outage minutes in the period, pooled by state -- the
    nearest thing to a customer site grouping the product has (there is no
    "customer site group" concept to group by instead; DECISIONS 071 bars
    naming customers at all). */
export function downtimeByStateBars(sites: PortfolioSite[], limit = 10): ReportBarItem[] {
  const totals = new Map<string, number>()
  for (const s of sites) {
    const minutes = s.summary?.outageMinutes ?? 0
    if (minutes <= 0) continue
    totals.set(s.state, (totals.get(s.state) ?? 0) + minutes)
  }
  return [...totals.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, limit)
}

/** The sites soonest to run out of fuel, as ranked bar items (days
    remaining, the estimate's own basis) -- the most urgent sites first. */
export function fuelDaysRemainingBars(sites: PortfolioSite[], limit = 10): ReportBarItem[] {
  return sites
    .map((s) =>
      s.fuel?.hoursRemaining != null
        ? { label: s.name, value: Math.round((s.fuel.hoursRemaining / 24) * 10) / 10 }
        : null
    )
    .filter((row): row is ReportBarItem => row !== null)
    .sort((a, b) => a.value - b.value)
    .slice(0, limit)
}

/** How many sites are low on or out of fuel right now. */
export function fuelCallouts(sites: PortfolioSite[]): ReportCallout[] {
  const items: ReportCallout[] = []
  const empty = sites.filter((s) => s.fuel?.empty).length
  if (empty > 0) {
    items.push({ label: empty === 1 ? 'Site out of fuel' : 'Sites out of fuel', value: String(empty), tone: 'danger' })
  }
  const low = sites.filter((s) => s.fuel?.low && !s.fuel.empty).length
  if (low > 0) {
    items.push({ label: low === 1 ? 'Site low on fuel' : 'Sites low on fuel', value: String(low), tone: 'warning' })
  }
  return items
}

// ---- Exports tab: incident register ----------------------------------------

const INCIDENT_CATEGORY_LABELS: Record<string, string> = {
  grid_loss: 'Grid power loss',
  building_supply_loss: 'Building supply loss',
  generator_failure: 'Generator failure',
  low_fuel: 'Low fuel',
  battery_failure: 'Battery failure',
  rectifier_fault: 'Rectifier fault',
  electrical_fault: 'Electrical fault',
  access_restriction: 'Access issue',
  other: 'Other',
}

/** Incidents whose start falls inside [from, to], Lagos dates, both ends included. */
export function incidentsInRange(incidents: ReporterIncident[], from: string, to: string): ReporterIncident[] {
  return incidents.filter((incident) => {
    const date = lagosDateOf(incident.startedAt)
    return date >= from && date <= to
  })
}

/** Incidents in the period, grouped by category, as ranked bar items. */
export function incidentCategoryBars(incidents: ReporterIncident[]): ReportBarItem[] {
  const counts = new Map<string, number>()
  for (const incident of incidents) {
    const label = INCIDENT_CATEGORY_LABELS[incident.category] ?? incident.category
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return [...counts.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value)
}

const SEVERITY_DONUT_LABELS = { minor: 'Minor', major: 'Major', critical: 'Critical' } as const
const SEVERITY_DONUT_COLORS = {
  minor: '--color-primary-600',
  major: '--color-warning-500',
  critical: '--color-danger-600',
} as const

/** Incidents in the period, split by severity, as donut slices -- the PDF's
    replacement for a per-incident detail table (DECISIONS 096). */
export function incidentSeverityDonutSlices(incidents: ReporterIncident[]): DonutSlice[] {
  const counts = { minor: 0, major: 0, critical: 0 }
  for (const incident of incidents) counts[incident.severity] += 1
  return (Object.keys(counts) as (keyof typeof counts)[])
    .filter((key) => counts[key] > 0)
    .map((key) => ({ label: SEVERITY_DONUT_LABELS[key], value: counts[key], colorVar: SEVERITY_DONUT_COLORS[key] }))
}

/** How many incidents started, how many are still open, and the longest-open one. */
export function incidentRegisterCallouts(incidents: ReporterIncident[]): ReportCallout[] {
  if (incidents.length === 0) return []
  const items: ReportCallout[] = [{ label: 'Incidents started', value: String(incidents.length), tone: 'neutral' }]
  const open = incidents.filter((i) => !i.restoredAt)
  const longestOpen = [...open].sort(
    (a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime()
  )[0]
  if (open.length > 0) {
    items.push({
      label: open.length === 1 ? 'Still open' : 'Still open',
      value: String(open.length),
      sub: longestOpen
        ? `Longest: ${longestOpen.siteName ?? longestOpen.ref}, since ${formatDateTimeWAT(longestOpen.startedAt)}`
        : undefined,
      tone: 'warning',
    })
  }
  const overdue = incidents.filter((i) => i.overdue).length
  if (overdue > 0) {
    items.push({
      label: overdue === 1 ? 'Overdue update' : 'Overdue updates',
      value: String(overdue),
      tone: 'danger',
    })
  }
  return items
}

/** Mean, median and 90th-percentile restore time, for the incidents that
    have been restored -- the card always says how many that is and how
    many are still open (frontend/CLAUDE.md §11: the mean time to restore
    averages only restored outages). */
export function incidentRestoreTimeCallouts(incidents: ReporterIncident[]): ReportCallout[] {
  const restored = incidents.filter((i) => i.restoredAt)
  const minutes = restored
    .map((i) => minutesBetween(i.startedAt, i.restoredAt as string))
    .filter((m) => m >= 0)
  if (minutes.length === 0) return []
  const open = incidents.length - restored.length
  const sub = open > 0 ? `${restored.length} restored, ${open} still open` : `${restored.length} restored`
  return [
    { label: 'Mean time to restore', value: formatMinutesTotal(Math.round(mean(minutes))), sub, tone: 'neutral' },
    { label: 'Median time to restore', value: formatMinutesTotal(Math.round(median(minutes))), tone: 'neutral' },
    {
      label: '90th percentile restore time',
      value: formatMinutesTotal(Math.round(percentile(minutes, 90))),
      sub: 'Slowest 10% of restorations',
      tone: 'warning',
    },
  ]
}

/** Mean restore time per fault category, restored incidents only, ranked. */
export function incidentRestoreTimeByCategoryBars(incidents: ReporterIncident[]): ReportBarItem[] {
  const byCategory = new Map<string, number[]>()
  for (const i of incidents) {
    if (!i.restoredAt) continue
    const minutes = minutesBetween(i.startedAt, i.restoredAt)
    if (minutes < 0) continue
    const label = INCIDENT_CATEGORY_LABELS[i.category] ?? i.category
    byCategory.set(label, [...(byCategory.get(label) ?? []), minutes])
  }
  return [...byCategory.entries()]
    .map(([label, minutes]) => ({ label, value: Math.round(mean(minutes)) }))
    .sort((a, b) => b.value - a.value)
}

/** Mean restore time per person who recorded the restoration -- the
    nearest thing the product tracks to "who worked it" (there is no
    separate field-engineer identity; DECISIONS 097). Restored incidents
    with a recorded restorer only. */
export function incidentRestoreTimeByOperatorBars(incidents: ReporterIncident[], limit = 10): ReportBarItem[] {
  const byOperator = new Map<string, number[]>()
  for (const i of incidents) {
    if (!i.restoredAt || !i.restoredByName) continue
    const minutes = minutesBetween(i.startedAt, i.restoredAt)
    if (minutes < 0) continue
    byOperator.set(i.restoredByName, [...(byOperator.get(i.restoredByName) ?? []), minutes])
  }
  return [...byOperator.entries()]
    .map(([label, minutes]) => ({ label, value: Math.round(mean(minutes)) }))
    .sort((a, b) => b.value - a.value)
    .slice(0, limit)
}

const MAX_ROOT_CAUSE_BARS = 6

/** The recorded root causes of closed incidents, exact text grouped and
    ranked, the long tail folded into one "Other" bar. Root cause is free
    text -- there is no controlled vocabulary beyond category -- so this
    only groups incidents that share the exact same recorded cause. */
export function incidentRootCauseBars(incidents: ReporterIncident[]): ReportBarItem[] {
  const counts = new Map<string, number>()
  for (const i of incidents) {
    const cause = i.rootCause?.trim()
    if (!cause) continue
    counts.set(cause, (counts.get(cause) ?? 0) + 1)
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1])
  const bars = ranked.slice(0, MAX_ROOT_CAUSE_BARS).map(([label, value]) => ({ label, value }))
  const restTotal = ranked.slice(MAX_ROOT_CAUSE_BARS).reduce((sum, [, n]) => sum + n, 0)
  if (restTotal > 0) bars.push({ label: 'Other recorded causes', value: restTotal })
  return bars
}

const AGE_BUCKETS = [
  { label: 'Under 24 hours', maxHours: 24 },
  { label: '1 to 3 days', maxHours: 72 },
  { label: '3 to 7 days', maxHours: 168 },
  { label: 'Over 7 days', maxHours: Infinity },
]

/** How long the still-open incidents have been open, bucketed -- an ageing
    view, counting every open incident whether or not it was ever restored. */
export function incidentAgeingBars(incidents: ReporterIncident[], now = new Date()): ReportBarItem[] {
  const open = incidents.filter((i) => !i.closedAt)
  const counts = new Map<string, number>(AGE_BUCKETS.map((b): [string, number] => [b.label, 0]))
  for (const i of open) {
    const hours = (now.getTime() - new Date(i.startedAt).getTime()) / 3_600_000
    // The last bucket's maxHours is Infinity, so this always matches something.
    const bucket = AGE_BUCKETS.find((b) => hours <= b.maxHours)!
    counts.set(bucket.label, (counts.get(bucket.label) ?? 0) + 1)
  }
  return AGE_BUCKETS.map((b) => ({ label: b.label, value: counts.get(b.label) ?? 0 })).filter((b) => b.value > 0)
}

type IncidentTimeField = 'startedAt' | 'restoredAt' | 'verifiedAt' | 'closedAt' | 'publishedAt'

const LIFECYCLE_STAGES: { label: string; from: IncidentTimeField; to: IncidentTimeField }[] = [
  { label: 'Start to restoration', from: 'startedAt', to: 'restoredAt' },
  { label: 'Restoration to verification', from: 'restoredAt', to: 'verifiedAt' },
  { label: 'Verification to closing', from: 'verifiedAt', to: 'closedAt' },
  { label: 'Closing to publication', from: 'closedAt', to: 'publishedAt' },
]

/** The mean time an incident spends in each stage it has reached -- start
    to restoration, restoration to verification, verification to closing,
    and closing to publication. Each bar only counts incidents that reached
    both ends of that stage. */
export function incidentLifecycleStageBars(incidents: ReporterIncident[]): ReportBarItem[] {
  return LIFECYCLE_STAGES.map(({ label, from, to }) => {
    const minutes: number[] = []
    for (const i of incidents) {
      const start = i[from]
      const end = i[to]
      if (!start || !end) continue
      const m = minutesBetween(start, end)
      if (m >= 0) minutes.push(m)
    }
    return minutes.length > 0 ? { label, value: Math.round(mean(minutes)) } : null
  }).filter((row): row is ReportBarItem => row !== null)
}

// ---- Exports tab: commissioning backlog ------------------------------------

/** The sites waiting longest for acceptance, as ranked bar items -- the
    PDF's replacement for a per-site detail table (DECISIONS 096). */
export function backlogLongestWaitingBars(acceptances: Acceptance[], limit = 10): ReportBarItem[] {
  return [...acceptances]
    .sort((a, b) => b.readyAgeHours - a.readyAgeHours)
    .slice(0, limit)
    .map((a) => ({ label: a.siteName ?? a.siteId, value: Math.round(a.readyAgeHours) }))
}

/** The backlog grouped by stage, as ranked bar items. */
export function backlogStageBars(acceptances: Acceptance[]): ReportBarItem[] {
  const counts = new Map<string, number>()
  for (const a of acceptances) {
    const label = acceptanceStageLabel(a.stage).label
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return [...counts.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value)
}

/** How many sites are in the backlog, how many are overdue, and the longest waiting. */
export function backlogCallouts(acceptances: Acceptance[]): ReportCallout[] {
  if (acceptances.length === 0) return []
  const items: ReportCallout[] = [
    { label: 'Sites awaiting acceptance', value: String(acceptances.length), tone: 'neutral' },
  ]
  const overdue = acceptances.filter((a) => a.overdue).length
  if (overdue > 0) {
    items.push({ label: 'Overdue', value: String(overdue), tone: 'danger' })
  }
  const longestWaiting = [...acceptances].sort((a, b) => b.readyAgeHours - a.readyAgeHours)[0]
  if (longestWaiting && longestWaiting.readyAgeHours > 0) {
    items.push({
      label: 'Longest waiting',
      value: `${Math.round(longestWaiting.readyAgeHours)} h`,
      sub: longestWaiting.siteName ?? longestWaiting.siteId,
      tone: 'warning',
    })
  }
  return items
}

type AcceptanceTimeField = 'requestedAt' | 'builtAt' | 'readyAt' | 'inspectedAt'

const STAGE_TIMESTAMP: Partial<Record<AcceptanceStage, AcceptanceTimeField>> = {
  requested: 'requestedAt',
  built: 'builtAt',
  ready_for_inspection: 'readyAt',
  inspected: 'inspectedAt',
}

/** How many days, on average, backlog sites currently in each stage have
    been there -- time in whichever stage a site is in right now, not
    readyAgeHours (which is fixed to the ready-for-inspection moment
    specifically). A stage with no timestamp of its own (on_hold has no
    "held at" field) falls back to the record's last update. */
export function backlogDaysPerStageBars(acceptances: Acceptance[], now = new Date()): ReportBarItem[] {
  const byStage = new Map<string, number[]>()
  for (const a of acceptances) {
    const field = STAGE_TIMESTAMP[a.stage]
    const since = (field ? a[field] : undefined) ?? a.updatedAt
    if (!since) continue
    const days = (now.getTime() - new Date(since).getTime()) / 86_400_000
    if (days < 0) continue
    const label = acceptanceStageLabel(a.stage).label
    byStage.set(label, [...(byStage.get(label) ?? []), days])
  }
  return [...byStage.entries()]
    .map(([label, days]) => ({ label, value: Math.round(mean(days) * 10) / 10 }))
    .sort((a, b) => b.value - a.value)
}

// ---- Exports tab: monthly performance --------------------------------------

const SLA_DONUT_LABELS = { met: 'Met', at_risk: 'At risk', missed: 'Missed' } as const
const SLA_DONUT_COLORS = {
  met: '--color-primary-600',
  at_risk: '--color-warning-500',
  missed: '--color-danger-600',
} as const

/** How many judged sites meet, risk missing, or miss the SLA target, as donut slices. */
export function performanceSlaDonutSlices(preview: MonthlyPerformancePreview): DonutSlice[] {
  const counts = { met: 0, at_risk: 0, missed: 0 }
  for (const site of preview.sites) {
    if (site.slaStatus && site.slaStatus in counts) counts[site.slaStatus] += 1
  }
  return (Object.keys(counts) as (keyof typeof counts)[])
    .filter((key) => counts[key] > 0)
    .map((key) => ({ label: SLA_DONUT_LABELS[key], value: counts[key], colorVar: SLA_DONUT_COLORS[key] }))
}

/** The sites furthest below their SLA target, as ranked bar items (availability percent). */
export function performanceBelowTargetBars(preview: MonthlyPerformancePreview, limit = 10): ReportBarItem[] {
  return preview.sites
    .filter((s) => s.belowTarget && s.availabilityPercent !== null)
    .sort((a, b) => (a.availabilityPercent ?? 0) - (b.availabilityPercent ?? 0))
    .slice(0, limit)
    .map((s) => ({ label: s.siteName, value: s.availabilityPercent ?? 0 }))
}

export function performanceCallouts(preview: MonthlyPerformancePreview): ReportCallout[] {
  const items: ReportCallout[] = []
  if (preview.averageAvailabilityPercent !== null) {
    items.push({
      label: 'Average availability',
      value: formatPercent(preview.averageAvailabilityPercent),
      tone: 'neutral',
    })
  }
  if (preview.sitesBelowTarget > 0) {
    items.push({
      label: preview.sitesBelowTarget === 1 ? 'Site below target' : 'Sites below target',
      value: String(preview.sitesBelowTarget),
      tone: 'danger',
    })
  }
  if (preview.incidentsStarted > 0) {
    items.push({ label: 'Incidents started', value: String(preview.incidentsStarted), tone: 'warning' })
  }
  return items
}

/** How the month's time split across power modes, pooled across every site
    with registry history in the month, as donut slices. */
export function performancePowerModeSlices(preview: MonthlyPerformancePreview): DonutSlice[] {
  const totals = new Map<string, number>()
  for (const site of preview.sites) {
    if (!site.powerModeMinutes) continue
    for (const [mode, minutes] of Object.entries(site.powerModeMinutes)) {
      totals.set(mode, (totals.get(mode) ?? 0) + minutes)
    }
  }
  return [...totals.entries()]
    .filter(([, value]) => value > 0)
    .map(([mode, value]) => ({
      label: POWER_MODE_LABELS[mode] ?? mode,
      value,
      colorVar: POWER_MODE_COLORS[mode] ?? OTHER_COLOR,
    }))
}

/** How much of the pooled power-mode time ran on the generator, as a chip
    beside the mix donut. Null when no site has registry history in the month. */
export function performanceGeneratorRelianceCallout(preview: MonthlyPerformancePreview): ReportCallout | null {
  const slices = performancePowerModeSlices(preview)
  const total = slices.reduce((sum, s) => sum + s.value, 0)
  if (total <= 0) return null
  const generator = slices.find((s) => s.label === POWER_MODE_LABELS.generator)
  const share = generator ? (100 * generator.value) / total : 0
  return {
    label: 'Generator reliance',
    value: `${share.toFixed(0)}%`,
    sub: 'Share of registry-tracked power time run on the generator',
    tone: share > 30 ? 'warning' : 'neutral',
  }
}

// ---- Exports tab: weekly exceptions -----------------------------------------

const EXCEPTION_REASON_LABELS: Record<string, string> = {
  outage: 'Outage',
  days_without_report: 'Days without a report',
  late_report: 'Late report',
  correction: 'Correction',
  open_incident: 'Open incident',
  overdue_incident: 'Overdue incident',
  open_dispute: 'Open dispute',
  repeat_short_outages: 'Repeat short outages',
}

/** The week's exception sites, grouped by reason, as ranked bar items. A site
    with more than one reason is counted once in each. */
export function exceptionReasonBars(preview: WeeklyExceptionsPreview): ReportBarItem[] {
  const counts = new Map<string, number>()
  for (const site of preview.sites) {
    for (const reason of site.reasons) {
      const label = EXCEPTION_REASON_LABELS[reason] ?? reason
      counts.set(label, (counts.get(label) ?? 0) + 1)
    }
  }
  return [...counts.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value)
}

/** The sites with the most outage minutes that week, as ranked bar items --
    the PDF's replacement for a per-site detail table (DECISIONS 096). */
export function exceptionOutageMinutesBars(preview: WeeklyExceptionsPreview, limit = 10): ReportBarItem[] {
  return preview.sites
    .filter((s) => s.outageMinutes > 0)
    .sort((a, b) => b.outageMinutes - a.outageMinutes)
    .slice(0, limit)
    .map((s) => ({ label: s.siteName, value: s.outageMinutes }))
}

export function exceptionCallouts(preview: WeeklyExceptionsPreview): ReportCallout[] {
  const items: ReportCallout[] = [
    {
      label: 'Sites with something to look at',
      value: `${preview.sites.length} of ${preview.sitesInView}`,
      tone: preview.sites.length > 0 ? 'warning' : 'neutral',
    },
  ]
  const totalOutageMinutes = preview.sites.reduce((sum, s) => sum + s.outageMinutes, 0)
  if (totalOutageMinutes > 0) {
    items.push({ label: 'Outage minutes', value: formatMinutesTotal(totalOutageMinutes), tone: 'danger' })
  }
  const openDisputes = preview.sites.reduce((sum, s) => sum + s.openDisputes, 0)
  if (openDisputes > 0) {
    items.push({
      label: openDisputes === 1 ? 'Open dispute' : 'Open disputes',
      value: String(openDisputes),
      tone: 'warning',
    })
  }
  const flapping = preview.sites.filter((s) => s.reasons.includes('repeat_short_outages')).length
  if (flapping > 0) {
    items.push({
      label: flapping === 1 ? 'Flapping site' : 'Flapping sites',
      value: String(flapping),
      sub: 'Three or more outages under 15 minutes this week',
      tone: 'warning',
    })
  }
  return items
}

/** The week's sites flagged as repeat short-outage offenders, ranked by how
    many short outages each had. */
export function exceptionRepeatOffenderBars(preview: WeeklyExceptionsPreview, limit = 10): ReportBarItem[] {
  return preview.sites
    .filter((s) => s.shortOutages > 0)
    .sort((a, b) => b.shortOutages - a.shortOutages)
    .slice(0, limit)
    .map((s) => ({ label: s.siteName, value: s.shortOutages }))
}

// ---- Exports tab: operations health (DECISIONS 097) ------------------------

/** The sites with the most late or backdated registry entries, ranked. */
export function opsHealthLateEntryBars(preview: OperationsHealthPreview, limit = 10): ReportBarItem[] {
  return preview.sites
    .filter((s) => s.lateEntries > 0)
    .sort((a, b) => b.lateEntries - a.lateEntries)
    .slice(0, limit)
    .map((s) => ({ label: s.siteName, value: s.lateEntries }))
}

/** The sites with the widest silent gap -- the longest stretch with no
    status entry at all in the period (a long one could just as well hide
    an unrecorded outage, not only a quiet, healthy site). */
export function opsHealthSilentGapBars(preview: OperationsHealthPreview, limit = 10): ReportBarItem[] {
  return preview.sites
    .filter((s) => s.silentGapHours > 0)
    .sort((a, b) => b.silentGapHours - a.silentGapHours)
    .slice(0, limit)
    .map((s) => ({ label: s.siteName, value: Math.round(s.silentGapHours) }))
}

/** Who voided the most registry entries in the period, ranked -- empty
    whenever the signed-in person holds no audit.read (never a zeroed chart
    in its place; preview.voidsByUser is absent entirely in that case). */
export function opsHealthVoidsByUserBars(preview: OperationsHealthPreview, limit = 10): ReportBarItem[] {
  if (!preview.voidsByUser) return []
  return preview.voidsByUser.slice(0, limit).map((a) => ({ label: a.userName ?? a.userId, value: a.count }))
}

/** How the period's time split across power modes, pooled across every site
    with registry history in the period, as donut slices. */
export function opsHealthPowerModeSlices(preview: OperationsHealthPreview): DonutSlice[] {
  const totals = new Map<string, number>()
  for (const site of preview.sites) {
    if (!site.powerModeMinutes) continue
    for (const [mode, minutes] of Object.entries(site.powerModeMinutes)) {
      totals.set(mode, (totals.get(mode) ?? 0) + minutes)
    }
  }
  return [...totals.entries()]
    .filter(([, value]) => value > 0)
    .map(([mode, value]) => ({
      label: POWER_MODE_LABELS[mode] ?? mode,
      value,
      colorVar: POWER_MODE_COLORS[mode] ?? OTHER_COLOR,
    }))
}

/** Registry-health counts for the period: late entries, voids, and the
    single widest silent gap across the scoped sites. */
export function opsHealthRegistryCallouts(preview: OperationsHealthPreview): ReportCallout[] {
  const items: ReportCallout[] = []
  const lateTotal = preview.sites.reduce((sum, s) => sum + s.lateEntries, 0)
  if (lateTotal > 0) {
    items.push({ label: lateTotal === 1 ? 'Late entry' : 'Late entries', value: String(lateTotal), tone: 'warning' })
  }
  const voidsTotal = preview.sites.reduce((sum, s) => sum + s.voids, 0)
  if (voidsTotal > 0) {
    items.push({ label: voidsTotal === 1 ? 'Voided entry' : 'Voided entries', value: String(voidsTotal), tone: 'neutral' })
  }
  const widestGap = [...preview.sites].sort((a, b) => b.silentGapHours - a.silentGapHours)[0]
  if (widestGap && widestGap.silentGapHours > 0) {
    items.push({
      label: 'Widest silent gap',
      value: `${Math.round(widestGap.silentGapHours)} h`,
      sub: widestGap.siteName,
      tone: widestGap.silentGapHours > 24 ? 'danger' : 'warning',
    })
  }
  return items
}

/** The approvals queue's open volume and ageing (always available), plus
    decided counts and the rejection rate for the period when the signed-in
    person also holds audit.read (preview.approvals.hasDecisionCounts says
    which; left out, never zero-filled, otherwise). */
export function opsHealthApprovalsCallouts(preview: OperationsHealthPreview): ReportCallout[] {
  const { approvals } = preview
  const items: ReportCallout[] = [
    {
      label: 'Open approvals',
      value: String(approvals.openCount),
      sub: approvals.openCount > 0 ? `Oldest waiting ${Math.round(approvals.oldestOpenHours)} h` : undefined,
      tone: approvals.openCount > 0 ? 'warning' : 'neutral',
    },
  ]
  if (approvals.hasDecisionCounts) {
    const decided =
      (approvals.registryApproved ?? 0) +
      (approvals.registryRejected ?? 0) +
      (approvals.maintenanceApproved ?? 0) +
      (approvals.maintenanceRejected ?? 0)
    if (decided > 0) {
      const rejected = (approvals.registryRejected ?? 0) + (approvals.maintenanceRejected ?? 0)
      items.push({
        label: 'Decided in the period',
        value: String(decided),
        sub: `${((100 * rejected) / decided).toFixed(0)}% rejected`,
        tone: rejected > 0 ? 'warning' : 'neutral',
      })
    }
  }
  return items
}

/** The sites with the shortest mean gap between fuel deliveries, ranked --
    the most frequently resupplied sites first; a long gap generally means
    an infrequently delivered site, not a problem by itself. */
export function opsHealthFuelDeliveryBars(preview: OperationsHealthPreview, limit = 10): ReportBarItem[] {
  if (!preview.fuel) return []
  return preview.fuel
    .filter((f) => f.meanDaysBetween !== undefined)
    .sort((a, b) => (a.meanDaysBetween ?? 0) - (b.meanDaysBetween ?? 0))
    .slice(0, limit)
    .map((f) => ({ label: f.siteName, value: Math.round((f.meanDaysBetween ?? 0) * 10) / 10 }))
}

/** How many fuel deliveries were recorded in the period, and at how many sites. */
export function opsHealthFuelCallouts(preview: OperationsHealthPreview): ReportCallout[] {
  if (!preview.fuel || preview.fuel.length === 0) return []
  const totalDeliveries = preview.fuel.reduce((sum, f) => sum + f.deliveries, 0)
  return [
    {
      label: 'Fuel deliveries',
      value: String(totalDeliveries),
      sub: `${preview.fuel.length} site${preview.fuel.length === 1 ? '' : 's'} with a delivery in the period`,
      tone: 'neutral',
    },
  ]
}
