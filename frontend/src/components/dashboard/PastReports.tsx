import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowDownTrayIcon,
  ArrowPathIcon,
  ChatBubbleLeftEllipsisIcon,
  ClockIcon,
  ExclamationTriangleIcon,
  PrinterIcon,
  ScaleIcon,
  SignalIcon,
} from '@heroicons/react/24/outline'

import { ROUTES } from '../../constants'
import {
  useDisputes,
  useDownloadDailySummariesMutation,
  useDownloadHourlyUptimeMutation,
  usePermissions,
  useRegistryOutages,
  useRegistrySummary,
  useSiteOperations,
  useSiteRegistry,
  useTickets,
} from '../../hooks'
import { AuthApiError } from '../../services'
import type {
  Dispute,
  RegistryBoardSite,
  RegistryDay,
  RegistryOutage,
  RegistryTopSite,
  RequestTarget,
  Ticket,
} from '../../types'
import {
  MAX_HOURLY_DAYS,
  MAX_HOUR_GRID_DAYS,
  MAX_RANGE_DAYS,
  RANGE_PRESETS,
  RANGE_PRESET_LABELS,
  causeBreakdown,
  causeDonutSlices,
  datesInRange,
  dayRequestRule,
  disputeForDay,
  downtimeConcentrationSlices,
  formatDayHeading,
  formatMinutesTotal,
  formatPercent,
  generatorMinutesOnDay,
  hourPoints,
  isInProgress,
  portfolioOutageCallouts,
  previousRange,
  reportTrend,
  resolveRange,
  restoreFigures,
  singleSiteOutageCallouts,
  topSitesBars,
  voltageExcursionCallout,
  voltageStats,
  weightedAvailability,
  shiftDate,
  toast,
  watToday,
  type HourPoint,
  type RangePreset,
} from '../../utils'
import { SkeletonChartRow, SkeletonStatCards } from '../skeletons'
import {
  AlertBanner,
  Button,
  DataTable,
  Field,
  Input,
  Select,
  StatusBadge,
  type Column,
} from '../ui'
import { PastReportsCharts, type PastDayPoint } from './PastReportsCharts'
import { PastReportsHourCharts } from './PastReportsHourCharts'
import { PastReportsHourGrid } from './PastReportsHourGrid'
import { PastReportsUptimeBar } from './PastReportsUptimeBar'
import { RegistryDayBadges } from './RegistryDayBadges'
import { RegistryHeatGrid } from './RegistryHeatGrid'
import { ReportBarChart } from './ReportBarChart'
import { ReportCallouts } from './ReportCallouts'
import { ReportDonutChart } from './ReportDonutChart'
import { ReportSectionHeader } from './ReportSectionHeader'
import { SitePicker } from './SitePicker'
import { VoltageChart } from './VoltageChart'
import type { RequestHandler } from './RequestActions'
import { StatCard } from './StatCard'

export interface PastReportsProps {
  /** Set inside one site's panel: that site only, and no site picker. */
  siteId?: string
  siteName?: string
  /** The sites the person can see, for the picker on the portfolio view. */
  sites: RegistryBoardSite[]
  /** True when the person holds registry.detail: generator hours, voltage and
      the fault behind each outage are shown to them. */
  canSeeDetail: boolean
  /** A customer's dispute or question about a day. */
  onRequest?: RequestHandler
  /** Opens one site on the registry: on a day, or on its Past reports tab. */
  onOpenSite: (siteId: string, options?: { day?: string; tab?: 'past' | 'settings' }) => void
  nowMs: number
}

const NO_DAYS: RegistryDay[] = []
const NO_OUTAGES: RegistryOutage[] = []
const NO_DISPUTES: Dispute[] = []
const NO_TICKETS: Ticket[] = []
const NO_TOP_SITES: RegistryTopSite[] = []
// How many of the sites with the most downtime the all-sites view asks for.
const TOP_SITES_LIMIT = 50
const TOP_SITES_SHOWN = 10
// The most sites one question can name (the server's limit).
const MAX_PICKED_SITES = 50
const NO_SITES_PICKED: string[] = []
// Finished days do not change, so an answer already loaded is reused this long.
const REUSE_MS = 60_000

interface DayRow {
  date: string
  day: RegistryDay | undefined
}

function minutesOrDash(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : formatMinutesTotal(value)
}

function hoursLabel(minutes: number | null): string {
  return minutes === null ? '—' : `${(minutes / 60).toFixed(1)} h`
}

interface DayRequestCellProps {
  row: DayRow
  siteId: string
  siteName: string
  today: string
  disputes: Dispute[]
  tickets: Ticket[]
  canDispute: boolean
  canAsk: boolean
  onRequest: RequestHandler
}

// "Dispute this day" and "Ask about this day", with what is already open. The
// same rules as the day card in the site panel (DECISIONS 082), kept short.
function DayRequestCell({
  row,
  siteId,
  siteName,
  today,
  disputes,
  tickets,
  canDispute,
  canAsk,
  onRequest,
}: DayRequestCellProps) {
  const rule = dayRequestRule(
    { date: row.date, basis: row.day?.basis ?? 'awaiting_approval', reportId: row.day?.report?.id },
    today
  )
  const target: RequestTarget = {
    siteId,
    siteName,
    date: row.date,
    reportId: rule.kind === 'dispute' ? rule.reportId : undefined,
  }
  const open = disputeForDay(disputes, row.date)
  const asked = tickets.filter((t) => t.status !== 'resolved' && t.aboutDate === row.date)
  return (
    <div className="flex flex-wrap items-center gap-2">
      {open ? (
        <Link
          to={`${ROUTES.CUSTOMER_DISPUTES}?dispute=${open.id}`}
          className="inline-flex min-h-11 items-center text-sm font-medium text-primary-700 underline"
        >
          {open.ref}
        </Link>
      ) : (
        canDispute &&
        rule.kind !== 'wait' && (
          <Button
            variant="outline"
            size="sm"
            icon={ScaleIcon}
            className="min-h-11"
            onClick={() => onRequest({ kind: 'dispute', target })}
          >
            {rule.kind === 'missing' ? 'Report as missing' : 'Dispute'}
          </Button>
        )
      )}
      {canAsk && (
        <Button
          variant="outline"
          size="sm"
          icon={ChatBubbleLeftEllipsisIcon}
          className="min-h-11"
          onClick={() => onRequest({ kind: 'ticket', target })}
        >
          Ask
        </Button>
      )}
      {asked.length > 0 && (
        <span className="text-xs text-text-muted">
          {asked.length === 1 ? '1 question open' : `${asked.length} questions open`}
        </span>
      )}
    </div>
  )
}

interface RestoreCounts {
  restored: number
  open: number
}

// What the mean-time-to-restore card says it is, as a short phrase, not a
// sentence: an average over the outages that have been restored, which is
// why one restored outage equals its own time.
function mttrCaption(restore: RestoreCounts | null, minutes: number | null): string {
  if (restore === null) return 'Restored outages only'
  const openPart = restore.open > 0 ? `, ${restore.open} open` : ''
  if (restore.restored === 0 || minutes === null) return `None restored yet${openPart}`
  if (restore.restored === 1) return `1 outage${openPart}`
  return `${restore.restored} restored${openPart}`
}

// The Past reports box: a run of days for one site or for all of them, as
// figures, two charts, an hour-by-hour grid and a table. Today is included as a
// day still going and is marked so everywhere. Days close by themselves at
// midnight, so nothing here is drafted or approved by a person; a day with no
// figures is a gap, never a zero.
export function PastReports({
  siteId,
  siteName,
  sites,
  canSeeDetail,
  onRequest,
  onOpenSite,
  nowMs,
}: PastReportsProps) {
  const permissions = usePermissions()
  const today = watToday(new Date(nowMs))
  const [preset, setPreset] = useState<RangePreset>('today')
  const [custom, setCustom] = useState({ from: shiftDate(today, -6), to: today })
  const [pickedSites, setPickedSites] = useState<string[]>(NO_SITES_PICKED)
  const [region, setRegion] = useState('')

  const { range, notice, error } = useMemo(
    () => resolveRange(preset, custom, today),
    [preset, custom, today]
  )
  const from = range?.from ?? ''
  const to = range?.to ?? ''
  const hasRange = range !== null
  // A range that ends today keeps moving, so it is asked for again each minute.
  const includesToday = hasRange && to >= today
  const refreshMs = includesToday ? REUSE_MS : undefined

  // One ticked site is the single-site view; two or more are added up together.
  const activeSiteId = siteId ?? (pickedSites.length === 1 ? pickedSites[0] : undefined)
  const multi = !siteId && pickedSites.length > 1
  const activeSite = sites.find((site) => site.siteId === activeSiteId)
  const activeSiteName = siteName ?? activeSite?.siteName ?? 'this site'
  const single = Boolean(activeSiteId)

  const registryQuery = useSiteRegistry(activeSiteId, from, to, {
    poll: false,
    enabled: hasRange,
    refreshMs,
  })
  // All sites: one registry summary for the whole run of days, and one more for
  // the chosen region, so no site is ever asked for on its own.
  const portfolioOn = hasRange && !single
  const summaryAllQuery = useRegistrySummary(
    { from, to, limit: TOP_SITES_LIMIT },
    { enabled: portfolioOn && !multi, staleTime: REUSE_MS, refreshMs }
  )
  const summaryPickedQuery = useRegistrySummary(
    { from, to, siteIds: pickedSites, limit: TOP_SITES_LIMIT },
    { enabled: portfolioOn && multi, staleTime: REUSE_MS, refreshMs }
  )
  const summaryRegionQuery = useRegistrySummary(
    { from, to, region, limit: TOP_SITES_LIMIT },
    { enabled: portfolioOn && Boolean(region), staleTime: REUSE_MS, refreshMs }
  )
  const summaryQuery = multi ? summaryPickedQuery : region ? summaryRegionQuery : summaryAllQuery
  const summary = summaryQuery.data
  // One site: its own outages, for the count, the mean time to restore and the causes.
  const outagesQuery = useRegistryOutages(
    { from, to, siteId: activeSiteId, limit: 200 },
    hasRange && single,
    refreshMs
  )

  // The same span immediately before this one, fully in the past, so the
  // stat cards can show a real "vs the period before" change -- never a
  // second poll, since a past period never moves.
  const prevRange = range ? previousRange(range) : null
  const prevRegistryQuery = useSiteRegistry(activeSiteId, prevRange?.from ?? '', prevRange?.to ?? '', {
    poll: false,
    enabled: hasRange && single && Boolean(prevRange),
  })
  const prevOutagesQuery = useRegistryOutages(
    { from: prevRange?.from ?? '', to: prevRange?.to ?? '', siteId: activeSiteId, limit: 200 },
    hasRange && single && Boolean(prevRange)
  )
  const prevSummaryAllQuery = useRegistrySummary(
    { from: prevRange?.from ?? '', to: prevRange?.to ?? '', limit: TOP_SITES_LIMIT },
    { enabled: portfolioOn && !multi && Boolean(prevRange), staleTime: REUSE_MS }
  )
  const prevSummaryPickedQuery = useRegistrySummary(
    { from: prevRange?.from ?? '', to: prevRange?.to ?? '', siteIds: pickedSites, limit: TOP_SITES_LIMIT },
    { enabled: portfolioOn && multi && Boolean(prevRange), staleTime: REUSE_MS }
  )
  const prevSummaryRegionQuery = useRegistrySummary(
    { from: prevRange?.from ?? '', to: prevRange?.to ?? '', region, limit: TOP_SITES_LIMIT },
    { enabled: portfolioOn && Boolean(region) && Boolean(prevRange), staleTime: REUSE_MS }
  )
  const prevSummaryQuery = multi
    ? prevSummaryPickedQuery
    : region
      ? prevSummaryRegionQuery
      : prevSummaryAllQuery
  const prevTotals = prevSummaryQuery.data?.totals

  // A customer's own open disputes and questions for the one site on screen.
  const customerRequests =
    permissions.can('published.read') &&
    (permissions.can('disputes.raise') || permissions.can('tickets.raise'))
  const requestsOn = customerRequests && single && Boolean(onRequest)
  const disputesQuery = useDisputes({ siteId: activeSiteId }, { enabled: requestsOn })
  const ticketsQuery = useTickets({ siteId: activeSiteId }, { enabled: requestsOn })

  const exportMutation = useDownloadDailySummariesMutation()
  const hourlyExportMutation = useDownloadHourlyUptimeMutation()

  // The regions the person's sites are in, read from the unfiltered summary.
  const regions = useMemo(
    () =>
      [...new Set((summaryAllQuery.data?.topSites ?? NO_TOP_SITES).map((site) => site.region))]
        .filter(Boolean)
        .sort(),
    [summaryAllQuery.data]
  )

  const outages = outagesQuery.data?.outages ?? NO_OUTAGES
  const outageListComplete = outagesQuery.data ? outagesQuery.data.total <= outages.length : false

  // One row for every day in the range, with the server's day when it sent one.
  const rows = useMemo<DayRow[]>(() => {
    if (!range || !single) return []
    const byDate = new Map((registryQuery.data?.days ?? NO_DAYS).map((d) => [d.date, d]))
    return datesInRange(range)
      .reverse()
      .map((date) => ({ date, day: byDate.get(date) }))
  }, [range, single, registryQuery.data])

  // Every day that has figures: the closed days and today, which is live.
  const closedDays = rows.flatMap((row) => (row.day?.totals ? [row.day] : []))

  const points = useMemo<PastDayPoint[]>(() => {
    if (single) {
      return [...rows].reverse().map(({ date, day }) => ({
        date,
        availabilityPct: day?.totals?.availabilityPercent ?? null,
        downtimeMinutes: day?.totals ? day.totals.downtimeMinutes : null,
        carriedOver: Boolean(day?.carriedOverFrom),
        inProgress: isInProgress(date, today),
      }))
    }
    return (summary?.days ?? []).map((day) => ({
      date: day.date,
      availabilityPct: day.availabilityPercent,
      // A day with no closed site has no figure, not zero minutes.
      downtimeMinutes: day.availabilityPercent === null ? null : day.downtimeMinutes,
      carriedOver: day.carriedOverSites > 0,
      inProgress: day.partial === true || isInProgress(day.date, today),
    }))
  }, [single, rows, summary, today])

  // One or two days are drawn hour by hour: a daily chart of a single day is
  // one point and says nothing.
  const hourly = hasRange && datesInRange(range).length <= MAX_HOURLY_DAYS
  const hours = useMemo<HourPoint[]>(() => {
    if (!hourly) return []
    if (single) return hourPoints(closedDays, nowMs)
    return (summary?.hours ?? []).map((hour) => ({
      at: new Date(hour.at).getTime(),
      availabilityPct: hour.availabilityPercent,
      downMinutes: hour.availabilityPercent === null ? null : hour.downtimeMinutes,
      inProgress: hour.partial,
    }))
  }, [hourly, single, closedDays, summary, nowMs])
  const hasHourFigures = hours.some((p) => p.availabilityPct !== null)
  // All sites together get an hour-by-day grid for up to a month; one site has
  // its own grid from the registry days below.
  const dayCount = hasRange ? datesInRange(range).length : 0
  const showPortfolioGrid =
    hasRange && !single && dayCount <= MAX_HOUR_GRID_DAYS && (summary?.hours.length ?? 0) > 0

  const loading = single ? registryQuery.isLoading : summaryQuery.isLoading
  const failed = single ? registryQuery.isError : summaryQuery.isError

  function retry() {
    if (single) {
      void registryQuery.refetch()
      void outagesQuery.refetch()
    } else {
      void summaryQuery.refetch()
    }
  }

  // The figures above the charts.
  const totals = summary?.totals
  const downtimeTotal = single
    ? closedDays.reduce((sum, d) => sum + (d.totals?.downtimeMinutes ?? 0), 0)
    : (totals?.downtimeMinutes ?? null)
  // One site: each day weighted by the minutes it covers, today only so far.
  const availability = single
    ? weightedAvailability(closedDays, today, nowMs)
    : (totals?.availabilityPercent ?? null)
  const outageCount = single
    ? (outagesQuery.data?.total ?? closedDays.reduce((sum, d) => sum + (d.totals?.outages ?? 0), 0))
    : (totals?.outages ?? null)
  // The outages that have ended and those still going, for the count and for
  // the mean time to restore. One site reads them from its own outage list,
  // which must be complete; all sites read them from the summary.
  const singleRestore = single && outageListComplete ? restoreFigures(outages) : null
  const restore: RestoreCounts | null = single
    ? singleRestore
    : totals?.restoredOutages !== undefined
      ? { restored: totals.restoredOutages, open: totals.openOutages ?? 0 }
      : null
  const restoreMinutes = single
    ? (singleRestore?.meanMinutes ?? null)
    : (totals?.mttrMinutes ?? null)
  const stillClosing = single
    ? 0
    : (summary?.days ?? [])
        .filter((d) => !(d.partial === true || isInProgress(d.date, today)))
        .reduce((sum, d) => sum + d.closingSites, 0)
  const summaryGeneratorHours = single
    ? null
    : (summary?.days ?? []).some((d) => d.generatorHours !== undefined)
      ? (summary?.days ?? []).reduce((sum, d) => sum + (d.generatorHours ?? 0), 0)
      : null
  const topSites = summary?.topSites ?? NO_TOP_SITES
  const [showAllTop, setShowAllTop] = useState(false)
  const topShown = showAllTop ? topSites : topSites.slice(0, TOP_SITES_SHOWN)
  const topMax = Math.max(1, ...topSites.map((site) => site.downtimeMinutes))
  // Voltage, generator hours and the fault behind an outage are shown to anyone
  // who holds registry.detail (everyone does by default). The chart explains an
  // empty site itself; the column needs readings.
  const showVoltageChart = single && canSeeDetail
  const showVoltage =
    showVoltageChart &&
    closedDays.some((d) => d.hours.some((h) => h.volts !== undefined && h.volts !== null))
  const operationsQuery = useSiteOperations(activeSiteId, showVoltageChart)
  const voltageRange =
    showVoltageChart &&
    operationsQuery.data &&
    operationsQuery.data.voltageMin !== null &&
    operationsQuery.data.voltageMax !== null
      ? { min: operationsQuery.data.voltageMin, max: operationsQuery.data.voltageMax }
      : null
  const causes = useMemo(() => causeBreakdown(outages), [outages])
  const causeSlices = causeDonutSlices(causes)
  const voltageCallout = showVoltageChart ? voltageExcursionCallout(closedDays, voltageRange) : null
  const calloutItems = single
    ? voltageCallout
      ? [...singleSiteOutageCallouts(outages), voltageCallout]
      : singleSiteOutageCallouts(outages)
    : portfolioOutageCallouts(topSites, downtimeTotal, restore, restoreMinutes)
  const concentrationSlices = downtimeConcentrationSlices(topSites, downtimeTotal)
  const topBars = topSitesBars(topSites)
  const generatorTotal = single
    ? closedDays.reduce((sum, d) => sum + (generatorMinutesOnDay(d) ?? 0), 0)
    : null
  const showGenerator =
    canSeeDetail && single && closedDays.some((d) => generatorMinutesOnDay(d) !== null)
  const restoreCaption = mttrCaption(restore, restoreMinutes)

  // The same figures, for the period immediately before this one -- a real
  // comparison instead of a sentence (owner direction: more charts, deltas
  // where there's a natural previous period to compare against).
  const prevClosedDays = (prevRegistryQuery.data?.days ?? NO_DAYS).filter((d) => d.totals)
  const prevTotalsForTrend = {
    availability: single
      ? weightedAvailability(prevClosedDays, today, nowMs)
      : (prevTotals?.availabilityPercent ?? null),
    downtime: single
      ? prevClosedDays.reduce((sum, d) => sum + (d.totals?.downtimeMinutes ?? 0), 0)
      : (prevTotals?.downtimeMinutes ?? null),
    outages: single ? (prevOutagesQuery.data?.total ?? null) : (prevTotals?.outages ?? null),
    restoreMinutes: single
      ? restoreFigures(prevOutagesQuery.data?.outages ?? NO_OUTAGES).meanMinutes
      : (prevTotals?.mttrMinutes ?? null),
  }
  const trendLabel = dayCount === 1 ? 'vs yesterday' : `vs the ${dayCount} days before`
  const availabilityTrend = reportTrend(availability, prevTotalsForTrend.availability, {
    higherIsBetter: true,
    label: trendLabel,
  })
  const downtimeTrend = reportTrend(downtimeTotal, prevTotalsForTrend.downtime, {
    higherIsBetter: false,
    label: trendLabel,
  })
  const outagesTrend = reportTrend(outageCount, prevTotalsForTrend.outages, {
    higherIsBetter: false,
    label: trendLabel,
  })
  const mttrTrend = reportTrend(restoreMinutes, prevTotalsForTrend.restoreMinutes, {
    higherIsBetter: false,
    label: trendLabel,
  })

  // Two facts that used to be sentence fragments in a paragraph, now chips
  // beside the rest -- a figure, not a story.
  const finalCallouts = [...calloutItems]
  if (stillClosing > 0) {
    finalCallouts.push({
      label: stillClosing === 1 ? 'Site-day still closing' : 'Site-days still closing',
      value: String(stillClosing),
      tone: 'neutral' as const,
    })
  }
  if (showGenerator && generatorTotal !== null) {
    finalCallouts.push({ label: 'Generator ran', value: hoursLabel(generatorTotal), tone: 'neutral' as const })
  }
  if (summaryGeneratorHours !== null) {
    finalCallouts.push({
      label: 'Generators ran',
      value: `${summaryGeneratorHours.toFixed(1)} h`,
      tone: 'neutral' as const,
    })
  }

  async function download() {
    if (!range) return
    try {
      await exportMutation.mutateAsync({
        from: range.from,
        to: range.to,
        siteId: activeSiteId,
        siteIds: multi ? pickedSites : undefined,
        region: single || multi ? undefined : region || undefined,
      })
      toast.success('Daily summaries downloaded.')
    } catch (err) {
      toast.error(err instanceof AuthApiError ? err.message : 'Could not download the export.')
    }
  }

  async function downloadHourly() {
    if (!range) return
    try {
      await hourlyExportMutation.mutateAsync({
        from: range.from,
        to: range.to,
        siteId: activeSiteId,
        siteIds: multi ? pickedSites : undefined,
        region: single || multi ? undefined : region || undefined,
      })
      toast.success('Hourly uptime downloaded.')
    } catch (err) {
      toast.error(err instanceof AuthApiError ? err.message : 'Could not download the export.')
    }
  }

  const dayColumns: Column<DayRow>[] = [
    {
      header: 'Day',
      accessor: (row) => row.date,
      sortable: true,
      cell: (row) => (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenSite(activeSiteId as string, { day: row.date })}
            className="min-h-11 cursor-pointer text-left font-medium text-primary-700 underline"
          >
            {formatDayHeading(row.date)}
          </button>
          {isInProgress(row.date, today) && <StatusBadge label="Today, in progress" tone="info" />}
        </div>
      ),
    },
    {
      header: 'Availability',
      accessor: (row) => row.day?.totals?.availabilityPercent ?? null,
      sortable: true,
      align: 'right',
      cell: (row) => formatPercent(row.day?.totals?.availabilityPercent ?? null),
    },
    {
      header: 'Down',
      accessor: (row) => row.day?.totals?.downtimeMinutes ?? null,
      sortable: true,
      align: 'right',
      cell: (row) => minutesOrDash(row.day?.totals?.downtimeMinutes),
    },
    {
      header: 'Outages',
      accessor: (row) => row.day?.totals?.outages ?? null,
      sortable: true,
      align: 'right',
      cell: (row) => row.day?.totals?.outages ?? '—',
    },
    ...(showVoltage
      ? [
          {
            header: 'Volts (min / avg / max)',
            accessor: (row: DayRow) => (row.day ? (voltageStats(row.day)?.avg ?? null) : null),
            sortable: true,
            align: 'right' as const,
            cell: (row: DayRow) => {
              const stats = row.day ? voltageStats(row.day) : null
              return stats
                ? `${stats.min.toFixed(1)} / ${stats.avg.toFixed(1)} / ${stats.max.toFixed(1)}`
                : '—'
            },
          },
        ]
      : []),
    ...(showGenerator
      ? [
          {
            header: 'Generator',
            accessor: (row: DayRow) => (row.day ? generatorMinutesOnDay(row.day) : null),
            sortable: true,
            align: 'right' as const,
            cell: (row: DayRow) => hoursLabel(row.day ? generatorMinutesOnDay(row.day) : null),
          },
        ]
      : []),
    {
      header: 'Notes',
      accessor: () => null,
      cell: (row) =>
        isInProgress(row.date, today) ? (
          <span className="text-sm text-text-muted">
            Still going: these figures can change before midnight.
          </span>
        ) : row.day?.totals ? (
          <span className="flex flex-wrap items-center gap-2">
            <RegistryDayBadges day={row.day} />
          </span>
        ) : (
          <span className="text-sm text-text-muted">This day is closing</span>
        ),
    },
    ...(requestsOn && onRequest
      ? [
          {
            header: 'Something wrong?',
            accessor: () => null,
            cell: (row: DayRow) => (
              <DayRequestCell
                row={row}
                siteId={activeSiteId as string}
                siteName={activeSiteName}
                today={today}
                disputes={disputesQuery.data ?? NO_DISPUTES}
                tickets={ticketsQuery.data ?? NO_TICKETS}
                canDispute={permissions.can('disputes.raise')}
                canAsk={permissions.can('tickets.raise')}
                onRequest={onRequest}
              />
            ),
          },
        ]
      : []),
  ]

  // Inside one site's panel the box is narrow, so everything stacks.
  const compact = Boolean(siteId)
  const subjectLabel = single
    ? activeSiteName
    : multi
      ? `${pickedSites.length} chosen sites`
      : region
        ? `${region} sites`
        : 'all your sites'

  return (
    <div className="flex flex-col gap-5">
      {hasRange && (
        <section
          className="hidden flex-col gap-1 border-b border-border pb-3 print:flex"
          aria-label="Report details"
        >
          <h2 className="text-lg font-semibold text-text">Uptime report: {subjectLabel}</h2>
          <p className="text-sm text-text">
            {formatDayHeading(from)} to {formatDayHeading(to)} ({dayCount}{' '}
            {dayCount === 1 ? 'day' : 'days'}) · Lagos time (WAT, UTC+1)
          </p>
          <p className="text-sm text-text-muted">
            From the Uptime Registry. A day with no figure is a gap, not zero.
          </p>
        </section>
      )}
      <section
        className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 print:hidden"
        aria-label="Choose the days"
      >
        <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${compact ? '' : 'lg:grid-cols-4'}`}>
          <Field label="Period" htmlFor="past-period">
            <Select
              id="past-period"
              value={preset}
              onChange={(event) => setPreset(event.target.value as RangePreset)}
            >
              {RANGE_PRESETS.map((value) => (
                <option key={value} value={value}>
                  {RANGE_PRESET_LABELS[value]}
                </option>
              ))}
            </Select>
          </Field>
          {preset === 'custom' && (
            <>
              <Field label="From" htmlFor="past-from">
                <Input
                  id="past-from"
                  type="date"
                  max={today}
                  value={custom.from}
                  onChange={(event) => setCustom((c) => ({ ...c, from: event.target.value }))}
                />
              </Field>
              <Field label="To" htmlFor="past-to">
                <Input
                  id="past-to"
                  type="date"
                  max={today}
                  value={custom.to}
                  onChange={(event) => setCustom((c) => ({ ...c, to: event.target.value }))}
                />
              </Field>
            </>
          )}
          {!siteId && (
            <Field label="Site" htmlFor="past-site">
              <SitePicker
                id="past-site"
                sites={sites}
                value={pickedSites}
                onChange={setPickedSites}
                max={MAX_PICKED_SITES}
              />
            </Field>
          )}
          {!single && !multi && regions.length > 1 && (
            <Field label="Region" htmlFor="past-region">
              <Select
                id="past-region"
                value={region}
                onChange={(event) => setRegion(event.target.value)}
              >
                <option value="">All regions</option>
                {regions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-text-muted">
            {hasRange
              ? `${subjectLabel}, ${formatDayHeading(from)} to ${formatDayHeading(to)} (${datesInRange(range).length} ${datesInRange(range).length === 1 ? 'day' : 'days'}, Lagos time).${includesToday ? ' Today is included and marked in progress.' : ''}`
              : 'Choose the days to look at.'}
          </p>
          {hasRange && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                icon={PrinterIcon}
                className="min-h-11"
                onClick={() => window.print()}
              >
                Print or save as PDF
              </Button>
              {permissions.can('exports.create') && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    icon={ArrowDownTrayIcon}
                    className="min-h-11"
                    disabled={dayCount > MAX_HOUR_GRID_DAYS}
                    loading={hourlyExportMutation.isPending}
                    onClick={downloadHourly}
                  >
                    Download hourly uptime (CSV)
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    icon={ArrowDownTrayIcon}
                    className="min-h-11"
                    loading={exportMutation.isPending}
                    onClick={download}
                  >
                    Download daily summaries (CSV)
                  </Button>
                </>
              )}
            </div>
          )}
        </div>
      </section>

      {hasRange && permissions.can('exports.create') && dayCount > MAX_HOUR_GRID_DAYS && (
        <p className="text-sm text-text-muted print:hidden">
          The hourly file covers up to {MAX_HOUR_GRID_DAYS} days. Choose a shorter period to
          download it.
        </p>
      )}

      {notice && <AlertBanner tone="info" title={notice} />}
      {error && <AlertBanner tone="warning" icon={ExclamationTriangleIcon} title={error} />}

      {hasRange && failed && (
        <AlertBanner
          tone="warning"
          icon={ExclamationTriangleIcon}
          title="Could not load these days."
          description="Nothing was lost. Try again, or choose a shorter period."
          action={{ label: 'Try again', onClick: retry }}
        />
      )}

      {hasRange && loading && (
        <>
          <SkeletonStatCards count={5} />
          <SkeletonChartRow />
        </>
      )}

      {hasRange && !loading && !failed && (
        <>
          <ReportSectionHeader title="Overview" />
          <div
            className={`grid grid-cols-1 gap-4 sm:grid-cols-2 print:break-inside-avoid ${compact ? '' : 'lg:grid-cols-4'}`}
          >
            <StatCard
              label="Availability"
              value={formatPercent(availability)}
              icon={SignalIcon}
              trend={availabilityTrend}
              caption={includesToday ? 'Today so far included' : undefined}
            />
            <StatCard
              label="Time DOWN"
              value={downtimeTotal === null ? '—' : formatMinutesTotal(downtimeTotal)}
              icon={ClockIcon}
              trend={downtimeTrend}
              caption={includesToday ? 'Today so far included' : undefined}
            />
            <StatCard
              label="Outages"
              value={outageCount ?? '—'}
              icon={ExclamationTriangleIcon}
              trend={outagesTrend}
              caption={restore && restore.open > 0 ? `${restore.open} still open` : undefined}
            />
            <StatCard
              label="Mean time to restore"
              value={restoreMinutes === null ? '—' : formatMinutesTotal(restoreMinutes)}
              icon={ArrowPathIcon}
              trend={mttrTrend}
              caption={restoreCaption}
            />
          </div>
          <ReportCallouts items={finalCallouts} />

          <ReportSectionHeader title="Daily trend" />
          {points.length > 0 && <PastReportsUptimeBar points={points} />}

          {hourly && hasHourFigures ? (
            <PastReportsHourCharts points={hours} stacked={compact} />
          ) : !hourly && points.length > 0 && points.some((p) => p.availabilityPct !== null) ? (
            <PastReportsCharts points={points} stacked={compact} />
          ) : (
            <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border p-6 text-sm text-text-muted">
              <p>
                No day in this period has figures yet. A site that joined the registry recently has
                none before its start date.
              </p>
              {preset !== 'last30' && (
                <Button variant="outline" size="sm" onClick={() => setPreset('last30')}>
                  Look at the last 30 days
                </Button>
              )}
            </div>
          )}

          {single ? (
            <>
              {(causeSlices.length > 0 || showVoltageChart) && (
                <>
                  <ReportSectionHeader title="Downtime breakdown" />
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    {causeSlices.length > 0 && (
                      <ReportDonutChart
                        title="Cause of downtime"
                        slices={causeSlices}
                        formatValue={(value) => formatMinutesTotal(value)}
                      />
                    )}
                    {showVoltageChart && (
                      <VoltageChart
                        siteId={activeSiteId as string}
                        days={closedDays}
                        canSetRange={permissions.can('sites.configure')}
                        onSetRange={siteId ? () => onOpenSite(siteId, { tab: 'settings' }) : undefined}
                      />
                    )}
                  </div>
                </>
              )}
              {closedDays.some((d) => d.hours.length > 0) && (
                <>
                  <ReportSectionHeader title="Hour by hour" />
                  <section className="flex flex-col gap-2" aria-label="Hour by hour">
                    <p className="text-xs text-text-muted print:hidden">
                      Press a row to open the day.
                    </p>
                    <RegistryHeatGrid
                      days={closedDays}
                      onOpenDay={(date) => onOpenSite(activeSiteId as string, { day: date })}
                      nowMs={nowMs}
                    />
                  </section>
                </>
              )}
              <ReportSectionHeader title="Detail" />
              <section className="flex flex-col gap-2" aria-label="Every day">
                <DataTable
                  data={rows}
                  columns={dayColumns}
                  getRowId={(row) => row.date}
                  searchable={false}
                  pageSize={15}
                  emptyMessage="No days in this period."
                />
              </section>
            </>
          ) : (
            <>
              {(topBars.length > 0 || concentrationSlices.length > 0) && (
                <>
                  <ReportSectionHeader title="Downtime breakdown" />
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    {topBars.length > 0 && (
                      <section className="flex flex-col gap-2" aria-label="Sites with the most downtime">
                        <h3 className="text-sm font-semibold text-text">Sites with the most DOWN time</h3>
                        <ReportBarChart
                          items={topBars}
                          formatValue={(value) => formatMinutesTotal(value)}
                          ariaLabel="Sites with the most downtime, in minutes"
                        />
                      </section>
                    )}
                    {concentrationSlices.length > 0 && (
                      <ReportDonutChart
                        title="Downtime concentration"
                        slices={concentrationSlices}
                        formatValue={(value) => formatMinutesTotal(value)}
                      />
                    )}
                  </div>
                </>
              )}
              {showPortfolioGrid && (
                <>
                  <ReportSectionHeader title="Hour by hour" />
                  <section className="flex flex-col gap-2" aria-label="Hour by hour">
                    <PastReportsHourGrid dates={datesInRange(range)} hours={summary?.hours ?? []} />
                  </section>
                </>
              )}
              <section
                className="flex flex-col gap-2 print:hidden"
                aria-label="Sites with the most downtime, detail"
              >
                <h3 className="text-sm font-semibold text-text">Every site with downtime</h3>
                <p className="text-sm text-text-muted">
                  Choose a site to open its Past reports, hour by hour.
                </p>
                {topSites.length === 0 ? (
                  <p className="rounded-lg border border-border p-4 text-sm text-text-muted">
                    No site had any time DOWN on these days.
                  </p>
                ) : (
                  <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
                    {topShown.map((site) => (
                      <li key={site.siteId}>
                        <button
                          type="button"
                          onClick={() => onOpenSite(site.siteId, { tab: 'past' })}
                          className="flex min-h-11 w-full cursor-pointer flex-col gap-1.5 px-4 py-3 text-left hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-primary"
                        >
                          <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                            <span className="font-medium text-text">
                              {site.siteName}
                              {site.region && (
                                <span className="ml-2 text-xs font-normal text-text-muted">
                                  {site.region}
                                </span>
                              )}
                            </span>
                            <span className="text-sm text-text-muted">
                              {formatMinutesTotal(site.downtimeMinutes)} DOWN
                              {' · '}
                              {site.outages === 1 ? '1 outage' : `${site.outages} outages`}
                              {' · '}
                              {formatPercent(site.availabilityPercent)}
                            </span>
                          </span>
                          <span
                            className="h-2 w-full rounded-full bg-surface-subtle"
                            aria-hidden="true"
                          >
                            <span
                              className="block h-2 rounded-full bg-danger-600"
                              style={{ width: `${(site.downtimeMinutes / topMax) * 100}%` }}
                            />
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {topSites.length > TOP_SITES_SHOWN && (
                  <div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="min-h-11"
                      onClick={() => setShowAllTop((value) => !value)}
                    >
                      {showAllTop ? 'Show fewer sites' : `Show all ${topSites.length} sites`}
                    </Button>
                  </div>
                )}
                {summary?.topSitesCapped && (
                  <p className="text-xs text-text-muted">
                    Showing the {topSites.length} sites with the most DOWN time of{' '}
                    {summary.sitesInScope}.
                  </p>
                )}
              </section>
            </>
          )}

          {single && causes.length > 0 && (
            <section className="flex flex-col gap-2 print:hidden" aria-label="Causes of outages">
              <h3 className="text-sm font-semibold text-text">
                What caused the outages{!outageListComplete && ' (the latest 200)'}
              </h3>
              <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
                {causes.map((cause) => (
                  <li
                    key={cause.label}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
                  >
                    <span className="font-medium text-text">{cause.label}</span>
                    <span className="text-text-muted">
                      {cause.outages === 1 ? '1 outage' : `${cause.outages} outages`}
                      {' · '}
                      {formatMinutesTotal(cause.minutes)} DOWN
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {hasRange && !loading && !failed && (
        <p className="text-xs text-text-muted">Up to {MAX_RANGE_DAYS} days can be shown at once.</p>
      )}
    </div>
  )
}
