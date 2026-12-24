import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDownTrayIcon,
  ChartPieIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  ExclamationTriangleIcon,
  WrenchScrewdriverIcon,
} from '@heroicons/react/24/outline'
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import {
  AlertRecipientsCard,
  DashboardPageHeader,
  DayRequests,
  DayUptimeTimeline,
  PastReports,
  PeriodUptimeTimeline,
  RegistryChangeList,
  RegistryStatusBadge,
  SiteFuelSettingsForm,
  SiteOperationsForm,
  SiteOutageCard,
  SitePowerBreakdown,
  SitePowerDay,
  SitePowerRangesForm,
  SitePowerTrend,
  SiteAboutSection,
  SiteAcceptanceWorkflow,
  SiteCheckinsSection,
  SiteAcceptanceSection,
  SiteMaintenanceSection,
  SiteRequestsSection,
  StatCard,
  TimelineAxis,
  TimelineBar,
  useRegistryFlows,
} from '../../components/dashboard'
import { SkeletonChartRow, SkeletonStatCards } from '../../components/skeletons'
import {
  AlertBanner,
  BasisBadge,
  Button,
  ChoiceGroup,
  DataTable,
  Field,
  IconButton,
  Input,
  Select,
  StatusBadge,
  Tabs,
  type Column,
} from '../../components/ui'
import { ROUTES, registrySitePath } from '../../constants'
import {
  useDisputes,
  useDownloadDailySummariesMutation,
  useDownloadHourlyUptimeMutation,
  useNow,
  usePermissions,
  useRegistryBoard,
  useRegistryOutages,
  useRegistrySummary,
  useSiteOverview,
  useSiteRegistry,
  useTickets,
} from '../../hooks'
import { AuthApiError, downloadPowerBreakdownCsv } from '../../services'
import type { RegistryBoardSite, RegistryOutage } from '../../types'
import { ALERT_KINDS } from '../../types'
import {
  REPORT_PERIODS,
  boardTodaySpans,
  componentLabel,
  formatDateTimeWAT,
  clockOrDateWAT,
  formatElapsed,
  formatMinutesWords,
  formatMinutesTotal,
  formatPercent,
  formatTimeWAT,
  pendingIsStale,
  periodRange,
  periodTitle,
  shiftPeriod,
  toast,
  todayWords,
  watToday,
  type ReportPeriod,
} from '../../utils'

type ReportTab =
  | 'report'
  | 'changes'
  | 'outage'
  | 'power'
  | 'fuel'
  | 'past'
  | 'checkins'
  | 'about'
  | 'requests'
  | 'maintenance'
  | 'acceptance'
  | 'emails'
  | 'settings'

const TABS: ReportTab[] = [
  'report',
  'changes',
  'outage',
  'power',
  'fuel',
  'past',
  'checkins',
  'about',
  'requests',
  'maintenance',
  'acceptance',
  'emails',
  'settings',
]
const NO_SITES: RegistryBoardSite[] = []
const NO_OUTAGES: RegistryOutage[] = []
const POWER_VIEW_TABS: { value: 'day' | 'report'; label: string }[] = [
  { value: 'day', label: 'Day' },
  { value: 'report', label: 'Report' },
]

function isDate(value: string | null): value is string {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value))
}

function outageWhen(outage: RegistryOutage, nowMs: number): string {
  const start = formatDateTimeWAT(outage.startedAt)
  if (!outage.restoredAt)
    return `${start} to now (${formatElapsed(outage.startedAt, nowMs)} so far)`
  const sameDay =
    new Date(outage.startedAt).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }) ===
    new Date(outage.restoredAt).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })
  return `${start} to ${sameDay ? formatTimeWAT(outage.restoredAt) : formatDateTimeWAT(outage.restoredAt)}`
}

// A site's report: one full page for every role, opened from the Uptime
// Registry. Where the site stands right now and what today looked like so far,
// then the chosen day, week or month: availability, an hour-by-hour bar of UP
// and DOWN from midnight to midnight, the power and current, the outages and
// the downloads. Everything else the site panel held (changes, the outage,
// power detail, fuel, past reports, who is emailed, settings) is a tab here.
export function SiteReport() {
  const { siteId } = useParams<{ siteId: string }>()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const permissions = usePermissions()
  const nowMs = useNow()
  const today = watToday(new Date(nowMs))

  const boardQuery = useRegistryBoard()
  const board = boardQuery.data
  const sites = board?.sites ?? NO_SITES
  const sortedSites = useMemo(
    () => [...sites].sort((a, b) => a.siteName.localeCompare(b.siteName)),
    [sites]
  )
  const site = sites.find((s) => s.siteId === siteId) ?? null
  const { flows, element: flowsElement } = useRegistryFlows(sites)

  // The period and its date live in the address, so a link, a refresh or Back
  // keeps them. "?day=" (from a dispute, a ticket or an older link) opens that day.
  const periodParam = searchParams.get('period')
  const period: ReportPeriod =
    periodParam === 'week' || periodParam === 'month' ? periodParam : 'day'
  const wantedDate = isDate(searchParams.get('date'))
    ? (searchParams.get('date') as string)
    : isDate(searchParams.get('day'))
      ? (searchParams.get('day') as string)
      : today
  const date = wantedDate > today ? today : wantedDate
  const tabParam = searchParams.get('tab') as ReportTab | null
  const [powerView, setPowerView] = useState<'day' | 'report'>('day')

  function update(changes: Record<string, string | null>) {
    const next = new URLSearchParams(searchParams)
    next.delete('day')
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key)
      else next.set(key, value)
    }
    setSearchParams(next, { replace: true })
  }

  const range = periodRange(period, date)
  const to = range.to > today ? today : range.to
  const includesToday = range.from <= today && today <= range.to
  const isCurrent = includesToday
  const nextStart = shiftPeriod(period, date, 1)

  const registryQuery = useSiteRegistry(site?.siteId, range.from, to, {
    poll: includesToday,
    enabled: Boolean(site),
  })
  const summaryQuery = useRegistrySummary(
    { from: range.from, to, siteId: site?.siteId },
    { enabled: Boolean(site), refreshMs: includesToday ? 30_000 : undefined }
  )
  const outagesQuery = useRegistryOutages(
    { from: range.from, to, siteId: site?.siteId, limit: 200 },
    Boolean(site),
    includesToday ? 30_000 : undefined
  )

  // A customer's own disputes and questions, so a day shows what is already open.
  const customerView = permissions.can('published.read')
  const customerRequests =
    customerView && (permissions.can('disputes.raise') || permissions.can('tickets.raise'))
  const disputesQuery = useDisputes(
    { siteId: site?.siteId },
    { enabled: Boolean(site) && customerRequests }
  )
  const ticketsQuery = useTickets(
    { siteId: site?.siteId },
    { enabled: Boolean(site) && customerRequests }
  )

  const hourly = useDownloadHourlyUptimeMutation()
  const daily = useDownloadDailySummariesMutation()
  const [powerDownloading, setPowerDownloading] = useState(false)

  // The site's own record (profile, acceptance, disputes): for every site the
  // person can see, live or not yet. A site not on the board (still being
  // built or accepted) gets the page without the registry parts.
  const overviewQuery = useSiteOverview(siteId)
  const overview = overviewQuery.data

  // A stale or mistyped site id goes back to the board rather than an empty page.
  useEffect(() => {
    if (siteId && !boardQuery.isLoading && board && !site && overviewQuery.isError) {
      navigate(ROUTES.UPTIME_REGISTRY, { replace: true })
    }
  }, [siteId, boardQuery.isLoading, board, site, overviewQuery.isError, navigate])

  const canSeeDetail = permissions.can('registry.detail')
  const canSeeFuel = permissions.can('fuel.read')
  // The outage tab is for Coloplus staff who hold incident access.
  const canSeeOutage = permissions.can('incidents.read')
  const canConfigure = permissions.can('sites.configure')
  const canConfigureEmails = permissions.can('alerts.configure')
  const canExport = permissions.can('exports.create')
  // Coloplus staff (not the customer's people): check-ins and tracking are theirs.
  const isStaff = !permissions.can('published.read')

  const tabs: { value: ReportTab; label: string }[] = [
    { value: 'report', label: 'Report' },
    ...(isStaff
      ? [
          {
            value: 'changes' as const,
            label:
              site && site.pendingEntries > 0
                ? `Changes (${site.pendingEntries} waiting)`
                : 'Changes',
          },
        ]
      : []),
    ...(canSeeOutage ? [{ value: 'outage' as const, label: 'Outage' }] : []),
    ...(canSeeDetail ? [{ value: 'power' as const, label: 'Power detail' }] : []),
    ...(canSeeFuel ? [{ value: 'fuel' as const, label: 'Fuel' }] : []),
    { value: 'past', label: 'Past reports' },
    ...(isStaff ? [{ value: 'checkins' as const, label: 'Check-ins' }] : []),
    { value: 'about', label: 'About' },
    { value: 'requests', label: 'Requests' },
    { value: 'maintenance', label: 'Maintenance' },
    ...(overview?.acceptance || permissions.can('acceptance.manage')
      ? [{ value: 'acceptance' as const, label: 'Acceptance' }]
      : []),
    ...(canConfigureEmails ? [{ value: 'emails' as const, label: 'Who is emailed' }] : []),
    ...(canConfigure ? [{ value: 'settings' as const, label: 'Settings' }] : []),
  ]
  const tab: ReportTab =
    tabParam && TABS.includes(tabParam) && tabs.some((item) => item.value === tabParam)
      ? tabParam
      : 'report'

  const days = registryQuery.data?.days
  const selectedDay = days?.find((day) => day.date === date)
  const totals = summaryQuery.data?.totals
  const outages = outagesQuery.data?.outages ?? NO_OUTAGES

  const outageColumns = useMemo<Column<RegistryOutage>[]>(
    () => [
      {
        header: 'Outage',
        accessor: (o) => o.startedAt,
        cell: (o) => (
          <div className="min-w-48">
            <p className="text-sm font-medium text-text">{outageWhen(o, nowMs)}</p>
            <p className="mt-0.5 text-xs text-text-muted">{o.ref ?? o.label}</p>
          </div>
        ),
      },
      {
        header: 'How long',
        accessor: (o) => o.durationMinutes ?? -1,
        cell: (o) => (
          <span className="text-sm text-text">
            {o.durationMinutes === null ? 'Still going' : formatMinutesTotal(o.durationMinutes)}
          </span>
        ),
      },
      {
        header: 'Cause',
        accessor: (o) => o.reason?.label ?? '',
        cell: (o) => (
          <span className="text-sm text-text">
            {o.reason
              ? `${o.reason.component ? `${componentLabel(o.reason.component)} · ` : ''}${o.reason.label}`
              : '—'}
          </span>
        ),
      },
      {
        header: 'Status',
        accessor: (o) => o.status,
        cell: (o) =>
          o.restoredAt ? (
            <StatusBadge label="Restored" tone="success" />
          ) : (
            <StatusBadge label="Still DOWN" tone="danger" />
          ),
      },
    ],
    [nowMs]
  )

  const canRaiseDispute = permissions.can('published.read') && permissions.can('disputes.raise')
  const canAsk = permissions.can('published.read') && permissions.can('tickets.raise')
  function recordTab(current: ReportTab, id: string, name: string) {
    const sectionProps = { siteId: id, overview, loading: overviewQuery.isLoading }
    if (current === 'about') return <SiteAboutSection {...sectionProps} />
    if (current === 'acceptance') {
      // Coloplus's side (start, built, inspection, hold) for staff; the
      // customer's own decision (inspect, accept, reject) for the customer.
      return isStaff ? (
        <SiteAcceptanceWorkflow site={{ id, name, tenantId: overview?.site?.tenantId ?? '' }} />
      ) : (
        <SiteAcceptanceSection {...sectionProps} siteName={name} />
      )
    }
    if (current === 'maintenance') {
      return (
        <SiteMaintenanceSection
          siteId={id}
          onPlan={permissions.can('maintenance.request') ? flows.planMaintenance : undefined}
        />
      )
    }
    if (current === 'requests') {
      return (
        <SiteRequestsSection
          {...sectionProps}
          siteName={name}
          onRaiseDispute={
            canRaiseDispute
              ? () => flows.request({ kind: 'dispute', target: { siteId: id, siteName: name } })
              : undefined
          }
          onCreateTicket={
            canAsk
              ? () => flows.request({ kind: 'ticket', target: { siteId: id, siteName: name } })
              : undefined
          }
        />
      )
    }
    return null
  }

  // A site the person can see that is not live yet: its record, no registry.
  if (!boardQuery.isLoading && board && !site && overview?.site) {
    const record = overview.site
    const notLiveTabs: { value: ReportTab; label: string }[] = [
      ...(overview.acceptance || permissions.can('acceptance.manage')
        ? [{ value: 'acceptance' as const, label: 'Acceptance' }]
        : []),
      { value: 'about', label: 'About' },
      { value: 'requests', label: 'Requests' },
      { value: 'maintenance', label: 'Maintenance' },
      // The kW ranges are set before a site can go to inspection (DECISIONS 099).
      ...(canConfigure ? [{ value: 'settings' as const, label: 'Settings' }] : []),
    ]
    const notLiveTab =
      tabParam && notLiveTabs.some((item) => item.value === tabParam)
        ? tabParam
        : (notLiveTabs[0]?.value ?? 'about')
    return (
      <div className="flex flex-col gap-6">
        <DashboardPageHeader
          eyebrow="Site report"
          title={record.name}
          subtitle={`${record.tenantId} · ${record.state} · this site is not live yet, so it has no uptime record.`}
          back={{ to: ROUTES.UPTIME_REGISTRY, label: 'Uptime Registry' }}
        />
        <AlertBanner
          tone="info"
          title="Not live yet"
          description="Its uptime, power and reports start once it is accepted and goes live. Until then, here is its record and where acceptance stands."
        />
        <Tabs<ReportTab>
          aria-label="Site sections"
          items={notLiveTabs}
          value={notLiveTab}
          onChange={(next) => update({ tab: next })}
        />
        {recordTab(notLiveTab, record.id, record.name)}
        {notLiveTab === 'settings' && (
          <div className="flex flex-col gap-3">
            <SitePowerRangesForm siteId={record.id} />
            <div className="mt-4 border-t border-border pt-4">
              <h3 className="text-base font-semibold text-text">Operating values</h3>
              <SiteOperationsForm siteId={record.id} canEditStartDate={canConfigure} />
            </div>
          </div>
        )}
        {flowsElement}
      </div>
    )
  }

  if (boardQuery.isLoading || !site || !board) {
    return (
      <div className="flex flex-col gap-6">
        <DashboardPageHeader
          eyebrow="Site report"
          title="Site report"
          back={{ to: ROUTES.UPTIME_REGISTRY, label: 'Uptime Registry' }}
        />
        {boardQuery.isError ? (
          <AlertBanner
            tone="warning"
            icon={ExclamationTriangleIcon}
            title="Could not load this site."
            description="Try refreshing the page."
          />
        ) : (
          <>
            <SkeletonStatCards count={4} />
            <SkeletonChartRow />
          </>
        )}
      </div>
    )
  }

  async function downloadPower() {
    if (!site) return
    setPowerDownloading(true)
    try {
      await downloadPowerBreakdownCsv({ siteId: site.siteId, from: range.from, to })
      toast.success('Power report downloaded.')
    } catch (err) {
      toast.error(
        err instanceof AuthApiError ? err.message : 'Could not download the power report.'
      )
    } finally {
      setPowerDownloading(false)
    }
  }

  function download(kind: 'hourly' | 'daily') {
    if (!site) return
    const mutation = kind === 'hourly' ? hourly : daily
    mutation.mutate(
      { from: range.from, to, siteId: site.siteId },
      {
        onSuccess: () =>
          toast.success(
            kind === 'hourly' ? 'Hour-by-hour file downloaded.' : 'Day-by-day file downloaded.'
          ),
        onError: (err) =>
          toast.error(err instanceof AuthApiError ? err.message : 'Could not download the file.'),
      }
    )
  }

  const stale =
    site.status === 'pending_confirmation' &&
    site.statusSince &&
    pendingIsStale(site.statusSince, nowMs)

  return (
    <div className="flex flex-col gap-6">
      <DashboardPageHeader
        eyebrow="Site report"
        title={site.siteName}
        subtitle={`${site.tenantId} · ${site.state} · what this site is doing now and what it did, hour by hour.`}
        back={{ to: ROUTES.UPTIME_REGISTRY, label: 'Uptime Registry' }}
      />

      {/* Filters: which site, which period, and how fresh the figures are. */}
      <section
        aria-label="Choose the site and the period"
        className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:flex-wrap lg:items-end">
          <Field label="Site" htmlFor="site-report-site" className="w-full lg:w-72">
            <Select
              id="site-report-site"
              value={site.siteId}
              onChange={(event) => {
                const query = new URLSearchParams(searchParams)
                query.delete('day')
                const suffix = query.size > 0 ? `?${query.toString()}` : ''
                navigate(`${registrySitePath(event.target.value)}${suffix}`)
              }}
            >
              {sortedSites.map((s) => (
                <option key={s.siteId} value={s.siteId}>
                  {s.siteName} · {s.state}
                  {s.status === 'down' ? ' · DOWN' : ''}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-text">Show</span>
            <ChoiceGroup
              aria-label="Period"
              options={REPORT_PERIODS}
              value={period}
              onChange={(next) => update({ period: next === 'day' ? null : next })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-text">
              {period === 'day' ? 'Day' : period === 'week' ? 'Week (Monday to Sunday)' : 'Month'}
            </span>
            <div className="flex flex-wrap items-center gap-1">
              <IconButton
                icon={ChevronLeftIcon}
                label={`The ${period} before`}
                variant="secondary"
                onClick={() => update({ date: shiftPeriod(period, date, -1) })}
              />
              <div className="w-44">
                <Input
                  type="date"
                  aria-label="Go to a date"
                  max={today}
                  value={date}
                  onChange={(event) => event.target.value && update({ date: event.target.value })}
                />
              </div>
              <IconButton
                icon={ChevronRightIcon}
                label={`The ${period} after`}
                variant="secondary"
                disabled={nextStart > today}
                onClick={() => update({ date: nextStart })}
              />
              {!isCurrent && (
                <Button variant="outline" onClick={() => update({ date: null })}>
                  {period === 'day' ? 'Today' : period === 'week' ? 'This week' : 'This month'}
                </Button>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-1 border-t border-border pt-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-base font-semibold text-text">{periodTitle(period, date)}</p>
          <p className="inline-flex items-center gap-1.5 text-sm text-text-muted">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${includesToday ? 'animate-pulse bg-primary' : 'bg-text-muted'}`}
              aria-hidden="true"
            />
            {includesToday
              ? `Live · as of ${formatTimeWAT(board.asOf)} WAT · refreshes every 30 s`
              : 'Finished days · Lagos time (WAT, UTC+1)'}
          </p>
        </div>
      </section>

      {/* Where the site stands this minute, and today so far. */}
      <section
        aria-label="Status now"
        className="flex flex-col gap-4 rounded-lg border border-border bg-surface-subtle p-4"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <RegistryStatusBadge
                status={site.status}
                className={stale ? 'ring-2 ring-warning-700' : ''}
              />
              <span className="text-sm font-semibold text-text">right now</span>
              <span className="text-sm text-text-muted">· {formatTimeWAT(board.asOf)} WAT</span>
            </div>
            <p className="mt-1.5 text-sm text-text">{todayWords(site, nowMs)}</p>
            {isStaff &&
              (site.checkinDueAt && Date.parse(site.checkinDueAt) < nowMs ? (
                <p className="mt-1 text-sm font-semibold text-warning-700">
                  Update overdue: checked in to{' '}
                  {clockOrDateWAT(site.trackedUntil ?? site.checkinDueAt, nowMs)}, due by{' '}
                  {clockOrDateWAT(site.checkinDueAt, nowMs)}
                </p>
              ) : site.trackedUntil ? (
                <p className="mt-1 text-sm text-text-muted">
                  Checked in to {clockOrDateWAT(site.trackedUntil, nowMs)}
                  {site.checkinDueAt
                    ? ` · next update due by ${clockOrDateWAT(site.checkinDueAt, nowMs)}`
                    : ''}
                </p>
              ) : (
                <p className="mt-1 text-sm text-text-muted">Never checked in</p>
              ))}
            {site.status === 'pending_confirmation' && (
              <p
                className={`mt-1 text-sm ${stale ? 'font-semibold text-warning-700' : 'text-text-muted'}`}
              >
                {stale
                  ? 'Waiting a long time. Confirm it as DOWN with the cause, or mark the site UP. Until then its time counts as UP.'
                  : 'A sign of an outage, not confirmed yet. The time counts as UP until it is confirmed as DOWN or the site is marked UP.'}
              </p>
            )}
            {site.status === 'down' && site.reason && (
              <p className="mt-1 text-sm text-text">
                {site.reason.component ? `${componentLabel(site.reason.component)} · ` : ''}
                {site.reason.label}
                {site.incident && <span className="text-text-muted"> · {site.incident.label}</span>}
              </p>
            )}
            {canSeeDetail && (
              <p className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-text-muted">
                Generator {site.generator === 'running' ? 'running' : 'stopped'}
                {site.generator === 'running' && site.generatorSince
                  ? ` for ${formatElapsed(site.generatorSince, nowMs)}`
                  : ''}
                {' · '}Grid {site.grid === 'off' ? 'off' : 'on'}
                {site.power && site.power.kw !== null && (
                  <span>
                    · {site.power.kw.toFixed(2)} kW · {site.power.amps?.toFixed(2)} A
                  </span>
                )}
                {site.powerMode && (
                  <StatusBadge label={`Power: ${site.powerMode.label}`} tone="info" />
                )}
                {site.fuel && (
                  <span className="inline-flex items-center gap-1.5">
                    · Fuel est.{' '}
                    {site.fuel.litres === null ? '—' : `${Math.round(site.fuel.litres)} L`}
                    <BasisBadge basis="estimate" />
                    {site.fuel.low && <StatusBadge label="Low" tone="danger" />}
                  </span>
                )}
              </p>
            )}
          </div>
          {site.canChange && (
            <div className="flex flex-wrap gap-2 lg:max-w-md lg:justify-end">
              {site.status === 'up' && (
                <>
                  <Button variant="danger" onClick={() => flows.record('down', site.siteId)}>
                    Mark DOWN
                  </Button>
                  <Button variant="outline" onClick={() => flows.pending('mark', site.siteId)}>
                    Mark pending
                  </Button>
                  {isStaff && (
                    <Button variant="success" onClick={() => flows.checkin(site.siteId)}>
                      Site is up
                    </Button>
                  )}
                </>
              )}
              {site.status === 'pending_confirmation' && (
                <Button variant="danger" onClick={() => flows.pending('confirm', site.siteId)}>
                  Confirm DOWN
                </Button>
              )}
              {site.status !== 'up' && (
                <Button variant="success" onClick={() => flows.record('up', site.siteId)}>
                  Mark UP
                </Button>
              )}
              {canSeeDetail && (
                <Button variant="outline" onClick={() => flows.powerMode(site.siteId)}>
                  Change power mode
                </Button>
              )}
              <Button variant="outline" onClick={() => flows.pastOutage(site.siteId)}>
                Add a past outage
              </Button>
            </div>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            Today so far
          </p>
          <TimelineBar
            spans={boardTodaySpans(site.todayStatus)}
            date={today}
            nowMs={nowMs}
            size="sm"
          />
          <TimelineAxis />
        </div>
      </section>

      <Tabs<ReportTab>
        aria-label="Site report sections"
        items={tabs}
        value={tab}
        onChange={(next) => update({ tab: next === 'report' ? null : next })}
      />

      {tab === 'report' && (
        <div className="flex flex-col gap-6">
          {summaryQuery.isLoading ? (
            <SkeletonStatCards count={4} />
          ) : totals ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label="Availability"
                icon={ChartPieIcon}
                value={formatPercent(totals.availabilityPercent)}
                caption={includesToday ? 'So far · live, not final yet' : 'For the whole period'}
              />
              <StatCard
                label="Downtime"
                icon={ClockIcon}
                value={formatMinutesTotal(totals.downtimeMinutes)}
                caption={
                  totals.downtimeMinutes === 0 ? 'Up the whole time' : 'Time the site was DOWN'
                }
              />
              <StatCard
                label="Outages"
                icon={ExclamationTriangleIcon}
                value={totals.outages}
                caption={`${totals.restoredOutages ?? 0} restored · ${totals.openOutages ?? 0} still open`}
              />
              <StatCard
                label="Mean time to restore"
                icon={WrenchScrewdriverIcon}
                value={totals.mttrMinutes === null ? '—' : formatMinutesTotal(totals.mttrMinutes)}
                caption={
                  totals.restoredOutages
                    ? `Average of ${totals.restoredOutages} restored outage${totals.restoredOutages === 1 ? '' : 's'}${totals.openOutages ? `; ${totals.openOutages} still open` : ''}`
                    : 'No outage restored in this period'
                }
              />
            </div>
          ) : null}

          <section
            className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4"
            aria-label="Uptime, hour by hour"
          >
            <div>
              <h3 className="text-base font-semibold text-text">
                {period === 'day' ? 'Uptime, hour by hour' : 'Uptime, day by day'}
              </h3>
              <p className="text-sm text-text-muted">
                {period === 'day'
                  ? 'From 00:00 to 24:00, Lagos time. UP stays UP until someone records a change.'
                  : 'One bar per day, from midnight to midnight. Pick a day to see it hour by hour.'}
              </p>
            </div>
            {registryQuery.isLoading ? (
              <SkeletonChartRow />
            ) : registryQuery.isError ? (
              <AlertBanner
                tone="warning"
                title="Could not load the record for this site."
                description="Try again in a moment."
              />
            ) : period === 'day' ? (
              <>
                <DayUptimeTimeline day={selectedDay} nowMs={nowMs} canSeeDetail={canSeeDetail} />
                {/* Staff only (DECISIONS 106): unverified time still reads UP. */}
                {isStaff &&
                  selectedDay?.unverifiedMinutes !== undefined &&
                  selectedDay.unverifiedMinutes > 0 && (
                    <p className="text-sm text-text-muted">
                      {formatMinutesWords(selectedDay.unverifiedMinutes)} of this day not yet
                      verified by a check-in. It still reads UP.
                    </p>
                  )}
              </>
            ) : (
              <PeriodUptimeTimeline
                dates={range.days}
                days={days ?? []}
                nowMs={nowMs}
                onOpenDay={(day) => update({ period: null, date: day })}
              />
            )}
            {period === 'day' && customerRequests && selectedDay && (
              <DayRequests
                siteId={site.siteId}
                siteName={site.siteName}
                date={selectedDay.date}
                basis={selectedDay.basis}
                reportId={selectedDay.report?.id}
                today={today}
                outages={outages}
                disputes={disputesQuery.data ?? []}
                tickets={ticketsQuery.data ?? []}
                canDispute={permissions.can('disputes.raise')}
                canAsk={permissions.can('tickets.raise')}
                onRequest={flows.request}
              />
            )}
          </section>

          {canSeeDetail && (
            <div className="rounded-lg border border-border bg-surface p-4">
              <SitePowerTrend
                siteId={site.siteId}
                period={period}
                from={range.from}
                to={to}
                periodEnd={range.to}
                latest={site.power}
                includesToday={includesToday}
              />
            </div>
          )}

          <section className="flex flex-col gap-3" aria-label="Outages in this period">
            <div>
              <h3 className="text-base font-semibold text-text">Outages in this period</h3>
              <p className="text-sm text-text-muted">
                Every time the site was DOWN, with when it came back and why. An outage entered
                later (a past outage) is here once it counts.
              </p>
            </div>
            <DataTable
              data={outages}
              columns={outageColumns}
              getRowId={(o) => o.id}
              loading={outagesQuery.isLoading}
              searchable={false}
              compact
              pageSize={10}
              emptyMessage={`No outages in this ${period}. The site was UP the whole time.`}
            />
          </section>

          {canExport && (
            <section
              className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
              aria-label="Download this report"
            >
              <div>
                <h3 className="text-base font-semibold text-text">Download this report</h3>
                <p className="text-sm text-text-muted">
                  {site.siteName} ({site.tenantId}) · {periodTitle(period, date)}
                  {includesToday ? ', up to now' : ''} · Lagos time (WAT, UTC+1) · minutes and
                  percent; power in kW, current in amps. A blank cell means nothing was reported,
                  never zero.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  icon={ArrowDownTrayIcon}
                  loading={hourly.isPending}
                  onClick={() => download('hourly')}
                >
                  Hour by hour (CSV)
                </Button>
                <Button
                  variant="outline"
                  icon={ArrowDownTrayIcon}
                  loading={daily.isPending}
                  onClick={() => download('daily')}
                >
                  Day by day (CSV)
                </Button>
                {canSeeDetail && (
                  <Button
                    variant="outline"
                    icon={ArrowDownTrayIcon}
                    loading={powerDownloading}
                    onClick={downloadPower}
                  >
                    Power and current (CSV)
                  </Button>
                )}
              </div>
            </section>
          )}
        </div>
      )}

      {tab === 'changes' &&
        (registryQuery.isLoading ? (
          <SkeletonChartRow />
        ) : (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-text-muted">
              Every entry for {periodTitle(period, date)}, with who made it and when.
            </p>
            <RegistryChangeList
              siteName={site.siteName}
              events={registryQuery.data?.events ?? []}
            />
          </div>
        ))}

      {tab === 'outage' && canSeeOutage && (
        <SiteOutageCard
          site={site}
          canManage={permissions.can('incidents.manage')}
          canRecord={permissions.can('incidents.create')}
        />
      )}

      {tab === 'power' && canSeeDetail && (
        <div className="flex flex-col gap-4">
          <Tabs
            aria-label="Power view"
            items={POWER_VIEW_TABS}
            value={powerView}
            onChange={setPowerView}
          />
          {powerView === 'day' ? (
            <SitePowerDay
              siteId={site.siteId}
              onSetRanges={canConfigure ? () => update({ tab: 'settings' }) : undefined}
            />
          ) : (
            <SitePowerBreakdown siteId={site.siteId} />
          )}
        </div>
      )}

      {tab === 'fuel' && (
        <div className="flex flex-col gap-3">
          {site.fuel ? (
            <div className="rounded-lg border border-border p-4 text-sm">
              <p className="flex flex-wrap items-center gap-2 font-medium text-text">
                {site.fuel.litres === null
                  ? 'No estimate yet'
                  : `Est. ${Math.round(site.fuel.litres)} L`}
                {site.fuel.hoursLeft !== null && ` · ${Math.round(site.fuel.hoursLeft)} h left`}
                <BasisBadge basis="estimate" />
                {site.fuel.low && <StatusBadge label="Low" tone="danger" />}
              </p>
              <p className="mt-1 text-text-muted">
                Worked out from the last delivery or tank reading and the minutes the generator has
                run.
                {site.fuel.thresholdLitres !== null &&
                  ` An alert goes out at ${Math.round(site.fuel.thresholdLitres)} L.`}
              </p>
            </div>
          ) : (
            <p className="rounded-lg border border-border p-4 text-sm text-text-muted">
              No fuel estimate yet. It needs the litres per running hour (under Fuel settings below)
              and a delivery or tank reading.
            </p>
          )}
          <div>
            <Button onClick={() => flows.fuel(site.siteId)}>Open the fuel record</Button>
          </div>
          <SiteFuelSettingsForm
            siteId={site.siteId}
            thresholdLitres={site.fuel ? site.fuel.thresholdLitres : undefined}
          />
        </div>
      )}

      {tab === 'past' && (
        <PastReports
          siteId={site.siteId}
          siteName={site.siteName}
          sites={[]}
          canSeeDetail={canSeeDetail}
          onRequest={customerRequests ? flows.request : undefined}
          onOpenSite={(_, options) => {
            if (options?.tab === 'settings') update({ tab: 'settings' })
            else if (options?.day) update({ tab: null, period: null, date: options.day })
          }}
          nowMs={nowMs}
        />
      )}

      {tab === 'emails' && (
        <div className="flex flex-col gap-3">
          <h3 className="text-base font-semibold text-text">Who is emailed about this site</h3>
          <p className="text-sm text-text-muted">
            Choose who is emailed when this site goes DOWN, comes back UP or runs low on fuel. Set
            separately for each site and each email. People are chosen from those who have access to
            this site. Until you choose, the people who approve entries on the site are emailed.
          </p>
          {ALERT_KINDS.map((kind) => (
            <AlertRecipientsCard key={kind} siteId={site.siteId} kind={kind} />
          ))}
        </div>
      )}

      {tab === 'checkins' && isStaff && (
        <SiteCheckinsSection
          siteId={site.siteId}
          siteName={site.siteName}
          from={range.from}
          to={to}
          nowMs={nowMs}
          onCheckin={
            site.canChange && site.status === 'up' ? () => flows.checkin(site.siteId) : undefined
          }
        />
      )}

      {recordTab(tab, site.siteId, site.siteName)}

      {tab === 'settings' && (
        <div className="flex flex-col gap-3">
          <h3 className="text-base font-semibold text-text">Operating values</h3>
          <SiteOperationsForm
            siteId={site.siteId}
            canEditStartDate={permissions.can('sites.configure')}
          />
          <div className="mt-4 border-t border-border pt-4">
            <SitePowerRangesForm siteId={site.siteId} />
          </div>
        </div>
      )}

      {flowsElement}
    </div>
  )
}

// The old site address (/sites/:id, and /sites/:id/acceptance from the
// acceptance email) opens the site's page, for every role.
function useRedirectTo(tab?: ReportTab) {
  const { id } = useParams<{ id: string }>()
  const { search } = useLocation()
  if (!id) return <Navigate to={ROUTES.UPTIME_REGISTRY} replace />
  const query = new URLSearchParams(search)
  if (tab) query.set('tab', tab)
  const suffix = query.size > 0 ? `?${query.toString()}` : ''
  return <Navigate to={`${registrySitePath(id)}${suffix}`} replace />
}

export function SiteAddressRedirect() {
  return useRedirectTo()
}

export function SiteAcceptanceRedirect() {
  return useRedirectTo('acceptance')
}
