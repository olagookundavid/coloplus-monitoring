import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowDownTrayIcon,
  ArrowPathIcon,
  ChatBubbleLeftEllipsisIcon,
  ClockIcon,
  ExclamationTriangleIcon,
  QuestionMarkCircleIcon,
  ScaleIcon,
  SignalIcon,
} from '@heroicons/react/24/outline'

import { ROUTES } from '../../constants'
import {
  useDisputes,
  useDownloadDailySummariesMutation,
  usePermissions,
  useRegistryOutages,
  useRegistrySummary,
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
  MAX_RANGE_DAYS,
  RANGE_PRESETS,
  RANGE_PRESET_LABELS,
  causeBreakdown,
  confirmedUpPercent,
  datesInRange,
  dayRequestRule,
  disputeForDay,
  formatDayHeading,
  formatMinutesTotal,
  formatPercent,
  generatorMinutesOnDay,
  meanRestoreMinutes,
  resolveRange,
  shiftDate,
  toast,
  watToday,
  type RangePreset,
} from '../../utils'
import { SkeletonChartRow, SkeletonStatCards } from '../skeletons'
import { AlertBanner, Button, DataTable, Field, Input, Select, type Column } from '../ui'
import { PastReportsCharts, type PastDayPoint } from './PastReportsCharts'
import { RegistryDayBadges } from './RegistryDayBadges'
import { RegistryHeatGrid } from './RegistryHeatGrid'
import type { RequestHandler } from './RequestActions'
import { StatCard } from './StatCard'

export interface PastReportsProps {
  /** Set inside one site's panel: that site only, and no site picker. */
  siteId?: string
  siteName?: string
  /** The sites the person can see, for the picker on the portfolio view. */
  sites: RegistryBoardSite[]
  /** True when the response carries the staff-only fields (generator hours,
      the fault behind each outage). A customer sees status and component only. */
  staffView: boolean
  /** A customer's dispute or question about a day. */
  onRequest?: RequestHandler
  /** Opens one site on the registry: on a day, or on its Past reports tab. */
  onOpenSite: (siteId: string, options?: { day?: string; tab?: 'past' }) => void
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

// The Past reports box: a run of finished days for one site or for all of them,
// as figures, two charts, an hour-by-hour grid and a table. Days close by
// themselves at midnight, so nothing here is drafted or approved by a person;
// minutes nobody recorded are shown as assumed, and a day with no closed figures
// is a gap, never a zero.
export function PastReports({
  siteId,
  siteName,
  sites,
  staffView,
  onRequest,
  onOpenSite,
  nowMs,
}: PastReportsProps) {
  const permissions = usePermissions()
  const today = watToday(new Date(nowMs))
  const yesterday = shiftDate(today, -1)

  const [preset, setPreset] = useState<RangePreset>('last7')
  const [custom, setCustom] = useState({ from: shiftDate(yesterday, -6), to: yesterday })
  const [pickedSite, setPickedSite] = useState('')
  const [region, setRegion] = useState('')

  const { range, notice, error } = useMemo(
    () => resolveRange(preset, custom, today),
    [preset, custom, today]
  )
  const from = range?.from ?? ''
  const to = range?.to ?? ''
  const hasRange = range !== null

  const activeSiteId = siteId ?? (pickedSite || undefined)
  const activeSite = sites.find((site) => site.siteId === activeSiteId)
  const activeSiteName = siteName ?? activeSite?.siteName ?? 'this site'
  const single = Boolean(activeSiteId)

  const registryQuery = useSiteRegistry(activeSiteId, from, to, {
    poll: false,
    enabled: hasRange,
  })
  // All sites: one registry summary for the whole run of days, and one more for
  // the chosen region, so no site is ever asked for on its own.
  const portfolioOn = hasRange && !single
  const summaryAllQuery = useRegistrySummary(
    { from, to, limit: TOP_SITES_LIMIT },
    { enabled: portfolioOn, staleTime: REUSE_MS }
  )
  const summaryRegionQuery = useRegistrySummary(
    { from, to, region, limit: TOP_SITES_LIMIT },
    { enabled: portfolioOn && Boolean(region), staleTime: REUSE_MS }
  )
  const summaryQuery = region ? summaryRegionQuery : summaryAllQuery
  const summary = summaryQuery.data
  // One site: its own outages, for the count, the mean time to restore and the causes.
  const outagesQuery = useRegistryOutages(
    { from, to, siteId: activeSiteId, limit: 200 },
    hasRange && single
  )

  // A customer's own open disputes and questions for the one site on screen.
  const customerRequests =
    permissions.can('published.read') &&
    (permissions.can('disputes.raise') || permissions.can('tickets.raise'))
  const requestsOn = customerRequests && single && Boolean(onRequest)
  const disputesQuery = useDisputes({ siteId: activeSiteId }, { enabled: requestsOn })
  const ticketsQuery = useTickets({ siteId: activeSiteId }, { enabled: requestsOn })

  const exportMutation = useDownloadDailySummariesMutation()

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

  const closedDays = rows.flatMap((row) => (row.day?.totals ? [row.day] : []))

  const points = useMemo<PastDayPoint[]>(() => {
    if (single) {
      return [...rows].reverse().map(({ date, day }) => ({
        date,
        availabilityPct: day?.totals?.availabilityPercent ?? null,
        confirmedPct: day ? confirmedUpPercent(day) : null,
        downtimeMinutes: day?.totals ? day.totals.downtimeMinutes : null,
        carriedOver: Boolean(day?.carriedOverFrom),
      }))
    }
    return (summary?.days ?? []).map((day) => ({
      date: day.date,
      availabilityPct: day.availabilityPercent,
      // The summary does not split entered from assumed time per day.
      confirmedPct: null,
      // A day with no closed site has no figure, not zero minutes.
      downtimeMinutes: day.availabilityPercent === null ? null : day.downtimeMinutes,
      carriedOver: day.carriedOverSites > 0,
    }))
  }, [single, rows, summary])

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
  const assumedTotal = single
    ? closedDays.reduce((sum, d) => sum + (d.totals?.assumedMinutes ?? 0), 0)
    : (totals?.assumedMinutes ?? null)
  const availabilityFigures = closedDays
    .map((d) => d.totals?.availabilityPercent)
    .filter((v): v is number => v !== null && v !== undefined)
  const availability = single
    ? availabilityFigures.length > 0
      ? availabilityFigures.reduce((a, b) => a + b, 0) / availabilityFigures.length
      : null
    : (totals?.availabilityPercent ?? null)
  const outageCount = single
    ? (outagesQuery.data?.total ?? closedDays.reduce((sum, d) => sum + (d.totals?.outages ?? 0), 0))
    : (totals?.outages ?? null)
  const restoreMinutes = single
    ? outageListComplete
      ? meanRestoreMinutes(outages)
      : null
    : (totals?.mttrMinutes ?? null)
  const daysInView = hasRange ? datesInRange(range).length : 0
  // Site-days with no closed figures, left out of every figure above.
  const daysWithoutReport = single
    ? daysInView - closedDays.length
    : (summary?.days ?? []).reduce((sum, d) => sum + Math.max(0, d.sites - d.closedSites), 0)
  const stillClosing = single
    ? 0
    : (summary?.days ?? []).reduce((sum, d) => sum + d.closingSites, 0)
  const summaryGeneratorHours = single
    ? null
    : (summary?.days ?? []).some((d) => d.generatorHours !== undefined)
      ? (summary?.days ?? []).reduce((sum, d) => sum + (d.generatorHours ?? 0), 0)
      : null
  const topSites = summary?.topSites ?? NO_TOP_SITES
  const [showAllTop, setShowAllTop] = useState(false)
  const topShown = showAllTop ? topSites : topSites.slice(0, TOP_SITES_SHOWN)
  const topMax = Math.max(1, ...topSites.map((site) => site.downtimeMinutes))
  const causes = useMemo(() => causeBreakdown(outages, staffView), [outages, staffView])
  const generatorTotal = single
    ? closedDays.reduce((sum, d) => sum + (generatorMinutesOnDay(d) ?? 0), 0)
    : null
  const showGenerator =
    staffView && single && closedDays.some((d) => generatorMinutesOnDay(d) !== null)

  async function download() {
    if (!range) return
    try {
      await exportMutation.mutateAsync({
        from: range.from,
        to: range.to,
        siteId: activeSiteId,
        region: single ? undefined : region || undefined,
      })
      toast.success('Daily summaries downloaded.')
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
        <button
          type="button"
          onClick={() => onOpenSite(activeSiteId as string, { day: row.date })}
          className="min-h-11 cursor-pointer text-left font-medium text-primary-700 underline"
        >
          {formatDayHeading(row.date)}
        </button>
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
    {
      header: 'Assumed',
      accessor: (row) => row.day?.totals?.assumedMinutes ?? null,
      sortable: true,
      align: 'right',
      cell: (row) =>
        row.day?.totals && row.day.totals.assumedMinutes > 0
          ? `${formatMinutesTotal(row.day.totals.assumedMinutes)} assumed`
          : minutesOrDash(row.day?.totals?.assumedMinutes),
    },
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
        row.day?.totals ? (
          <span className="flex flex-wrap items-center gap-2">
            <RegistryDayBadges day={row.day} />
          </span>
        ) : (
          <span className="text-sm text-text-muted">No closed report for this day</span>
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
  const subjectLabel = single ? activeSiteName : region ? `${region} sites` : 'all your sites'

  return (
    <div className="flex flex-col gap-5">
      <section
        className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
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
                  max={yesterday}
                  value={custom.from}
                  onChange={(event) => setCustom((c) => ({ ...c, from: event.target.value }))}
                />
              </Field>
              <Field label="To" htmlFor="past-to">
                <Input
                  id="past-to"
                  type="date"
                  max={yesterday}
                  value={custom.to}
                  onChange={(event) => setCustom((c) => ({ ...c, to: event.target.value }))}
                />
              </Field>
            </>
          )}
          {!siteId && (
            <Field label="Site" htmlFor="past-site">
              <Select
                id="past-site"
                value={pickedSite}
                onChange={(event) => setPickedSite(event.target.value)}
              >
                <option value="">All sites</option>
                {[...sites]
                  .sort((a, b) => a.siteName.localeCompare(b.siteName))
                  .map((site) => (
                    <option key={site.siteId} value={site.siteId}>
                      {site.siteName}
                    </option>
                  ))}
              </Select>
            </Field>
          )}
          {!single && regions.length > 1 && (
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
              ? `${subjectLabel}, ${formatDayHeading(from)} to ${formatDayHeading(to)} (${datesInRange(range).length} days, Lagos time). Only days that have finished.`
              : 'Choose the days to look at.'}
          </p>
          {permissions.can('exports.create') && hasRange && (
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
          )}
        </div>
      </section>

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
          <div
            className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${compact ? '' : 'lg:grid-cols-5'}`}
          >
            <StatCard
              label="Availability"
              value={formatPercent(availability)}
              icon={SignalIcon}
              caption="Counts time nobody recorded as UP"
            />
            <StatCard
              label="Time DOWN"
              value={downtimeTotal === null ? '—' : formatMinutesTotal(downtimeTotal)}
              icon={ClockIcon}
              caption="Entered, closed days only"
            />
            <StatCard
              label="Outages"
              value={outageCount ?? '—'}
              icon={ExclamationTriangleIcon}
              caption="Each outage counted once"
            />
            <StatCard
              label="Mean time to restore"
              value={restoreMinutes === null ? '—' : formatMinutesTotal(restoreMinutes)}
              icon={ArrowPathIcon}
              caption="Each outage counted once; only those that have ended"
            />
            <StatCard
              label="Assumed, not confirmed"
              value={assumedTotal === null ? '—' : formatMinutesTotal(assumedTotal)}
              icon={QuestionMarkCircleIcon}
              caption="UP only because nobody recorded anything"
            />
          </div>
          <p className="text-sm text-text-muted">
            From the Uptime Registry. A day closes by itself at midnight.
            {daysWithoutReport > 0 && (
              <>
                {' '}
                <strong className="text-text">
                  {daysWithoutReport} {single ? 'of these days have' : 'site-days have'} no closed
                  report
                </strong>{' '}
                and {daysWithoutReport === 1 ? 'is' : 'are'} left out of the figures and shown as
                gaps, never as zero.
              </>
            )}
            {stillClosing > 0 && (
              <>
                {' '}
                {stillClosing} site-{stillClosing === 1 ? 'day is' : 'days are'} still closing.
              </>
            )}
            {showGenerator && generatorTotal !== null && (
              <> The generator ran {hoursLabel(generatorTotal)} on these days.</>
            )}
            {summaryGeneratorHours !== null && (
              <> The generators ran {summaryGeneratorHours.toFixed(1)} h on these days.</>
            )}{' '}
            The outage count and the mean time to restore count each outage once, even when it ran
            past midnight.
          </p>

          {points.length > 0 && points.some((p) => p.availabilityPct !== null) ? (
            <PastReportsCharts points={points} stacked={compact} />
          ) : (
            <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border p-6 text-sm text-text-muted">
              <p>
                No day in this period has closed figures yet. A day closes at midnight, so a newly
                started site has none until its first full day.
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
              {closedDays.some((d) => d.hours.length > 0) && (
                <section className="flex flex-col gap-2" aria-label="Hour by hour">
                  <h3 className="text-sm font-semibold text-text">Hour by hour</h3>
                  <p className="text-sm text-text-muted">
                    Each row is a day and each cell an hour, so you can see from what time to what
                    time the site was DOWN. Press a row to open the day.
                  </p>
                  <RegistryHeatGrid
                    days={closedDays}
                    onOpenDay={(date) => onOpenSite(activeSiteId as string, { day: date })}
                    nowMs={nowMs}
                  />
                </section>
              )}
              <section className="flex flex-col gap-2" aria-label="Every day">
                <h3 className="text-sm font-semibold text-text">Every day</h3>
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
            <section className="flex flex-col gap-2" aria-label="Sites with the most downtime">
              <h3 className="text-sm font-semibold text-text">Sites with the most DOWN time</h3>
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
          )}

          {single && causes.length > 0 && (
            <section className="flex flex-col gap-2" aria-label="Causes of outages">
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
