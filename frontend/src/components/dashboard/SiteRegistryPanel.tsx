import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowPathIcon, LockClosedIcon } from '@heroicons/react/24/outline'

import { ROUTES } from '../../constants'
import {
  useDisputes,
  useDraftReportFromRegistryMutation,
  useNow,
  usePermissions,
  useRegistryOutages,
  useSiteRegistry,
  useTickets,
} from '../../hooks'
import { AuthApiError } from '../../services'
import type { RegistryBoardSite, RegistryDay, RegistryOutage } from '../../types'
import {
  componentLabel,
  formatDayHeading,
  formatElapsed,
  formatMinutesTotal,
  formatPercent,
  shiftDate,
  toast,
  watToday,
} from '../../utils'
import { SkeletonListItems } from '../skeletons'
import { AlertBanner, BasisBadge, Button, SidePanel, StatusBadge, Tabs } from '../ui'
import { AlertRecipientsCard } from './AlertRecipientsCard'
import { RegistryChangeList } from './RegistryChangeList'
import { DayRequests, type RequestHandler } from './RequestActions'
import type { RegistryEventKind } from './RegistryEventPanel'
import { RegistryHourStrip } from './RegistryHourStrip'
import { RegistryStatusBadge } from './RegistryStatusBadge'
import { ReportSourceBadge } from './ReportSourceBadge'
import { RequestRegistryCorrectionDialog } from './RequestRegistryCorrectionDialog'
import { SiteOperationsForm } from './SiteOperationsForm'
import { SiteOutageCard } from './SiteOutageCard'
import { ALERT_KINDS } from '../../types'

export interface SiteRegistryPanelProps {
  site: RegistryBoardSite | null
  open: boolean
  onClose: () => void
  onRecord: (kind: RegistryEventKind) => void
  onOpenFuel: () => void
  /** A customer chooses to dispute or ask about a day or an outage. */
  onRequest?: RequestHandler
}

type PanelTab = 'days' | 'changes' | 'outage' | 'fuel' | 'settings'

const DAYS_PER_PAGE = 7
// The registry answers for at most 62 days at a time.
const MAX_DAYS = 62

interface DayCardProps {
  day: RegistryDay
  customerView: boolean
  nowMs: number
  /** Reporters may fill a day's report from the registry. */
  onFill?: (day: RegistryDay) => void
  filling?: boolean
  /** Reporters may ask for a correction when an approved day has since changed. */
  onRequestCorrection?: (day: RegistryDay) => void
  /** A customer's dispute and question controls for this day. */
  requests?: ReactNode
  /** The day a link pointed at: scrolled to and outlined. */
  highlight?: boolean
}

function DayCard({
  day,
  customerView,
  nowMs,
  onFill,
  filling,
  onRequestCorrection,
  requests,
  highlight = false,
}: DayCardProps) {
  useEffect(() => {
    if (highlight) document.getElementById(`day-${day.date}`)?.scrollIntoView({ block: 'center' })
  }, [highlight, day.date])
  const hasGenerator = day.segments.some((segment) => segment.track === 'generator')
  const hasGrid = day.segments.some((segment) => segment.track === 'grid')
  // Every staff hour is marked simulated, so a customer's null readings never
  // open a voltage row.
  const hasVoltage = day.hours.some((hour) => hour.simulated === true)
  const totals = day.totals

  return (
    <li
      id={`day-${day.date}`}
      className={`rounded-lg border bg-surface p-3 ${highlight ? 'border-primary ring-2 ring-primary' : 'border-border'}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-text">{formatDayHeading(day.date)}</h4>
        <div className="flex flex-wrap items-center gap-2">
          {day.basis === 'approved' && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-text-muted">
              <LockClosedIcon className="h-3.5 w-3.5" aria-hidden="true" />
              Approved
            </span>
          )}
          {day.basis === 'live' && (
            <StatusBadge label={customerView ? 'Live · not yet approved' : 'Live'} tone="info" />
          )}
          {day.report && (
            <>
              <StatusBadge label={`Report: ${day.report.status}`} tone="neutral" />
              <ReportSourceBadge source={day.report.source} />
            </>
          )}
        </div>
      </div>

      {day.basis === 'awaiting_approval' || !totals ? (
        <p className="mt-3 rounded-lg bg-surface-subtle p-3 text-sm text-text-muted">
          Awaiting approval. This day is shown once its report is approved; until then it is neither
          confirmed up nor confirmed down.
        </p>
      ) : (
        <>
          <p className="mt-2 text-sm text-text-muted">
            Downtime{' '}
            <strong className="text-text">{formatMinutesTotal(totals.downtimeMinutes)}</strong>
            {' · '}Outages <strong className="text-text">{totals.outages}</strong>
            {' · '}MTTR{' '}
            <strong className="text-text">
              {totals.mttrMinutes === null ? '—' : formatMinutesTotal(totals.mttrMinutes)}
            </strong>
            {' · '}Availability{' '}
            <strong className="text-text">{formatPercent(totals.availabilityPercent)}</strong>
            {totals.assumedMinutes > 0 && (
              <>
                {' · '}
                <span className="font-medium text-text">
                  {formatMinutesTotal(totals.assumedMinutes)} assumed, not confirmed
                </span>
              </>
            )}
          </p>

          {day.changedAfterApproval && (
            <AlertBanner
              className="mt-3"
              tone="warning"
              title="Changed after approval"
              description={
                onRequestCorrection
                  ? 'The approved report stands until a correction is approved. Request a correction to bring the report in line with the registry; a second person approves it.'
                  : 'The approved report stands until a correction is approved. A field officer can request the correction; a second person approves it.'
              }
              action={
                onRequestCorrection
                  ? { label: 'Request correction', onClick: () => onRequestCorrection(day) }
                  : undefined
              }
            />
          )}

          {onFill && (
            <div className="mt-3">
              <Button
                variant="outline"
                size="sm"
                icon={ArrowPathIcon}
                loading={filling}
                onClick={() => onFill(day)}
              >
                Fill report from registry
              </Button>
            </div>
          )}

          <div className="mt-3 flex flex-col gap-3">
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">
                Status
              </p>
              <RegistryHourStrip
                date={day.date}
                track="status"
                segments={day.segments}
                hours={day.hours}
                showHours
                nowMs={nowMs}
              />
            </div>
            {hasGenerator && (
              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">
                  Generator
                </p>
                <RegistryHourStrip
                  date={day.date}
                  track="generator"
                  segments={day.segments}
                  hours={day.hours}
                  nowMs={nowMs}
                />
              </div>
            )}
            {hasGrid && (
              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">
                  Grid
                </p>
                <RegistryHourStrip
                  date={day.date}
                  track="grid"
                  segments={day.segments}
                  hours={day.hours}
                  nowMs={nowMs}
                />
              </div>
            )}
            {hasVoltage && (
              <div>
                <p className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
                  Volts
                  <BasisBadge basis="simulated" className="normal-case" />
                </p>
                <RegistryHourStrip
                  date={day.date}
                  track="voltage"
                  segments={day.segments}
                  hours={day.hours}
                  nowMs={nowMs}
                />
                <p className="mt-1 text-xs text-text-muted">
                  — means no reading: the site was down, or nothing was generated for that hour.
                </p>
              </div>
            )}
          </div>
        </>
      )}
      {requests}
    </li>
  )
}

// The outages that touched one day, as the customer's outage list gives them.
function outagesOnDay(outages: RegistryOutage[], date: string, today: string): RegistryOutage[] {
  return outages.filter((outage) => {
    const first = watToday(new Date(outage.startedAt))
    const last = outage.restoredAt ? watToday(new Date(outage.restoredAt)) : today
    return first <= date && date <= last
  })
}

// The site's own registry: where it stands now, the record of every day as
// hourly strips, and every change with who made it and when. Fuel and
// Settings tabs appear only for people allowed to see or change them.
export function SiteRegistryPanel({
  site,
  open,
  onClose,
  onRecord,
  onOpenFuel,
  onRequest,
}: SiteRegistryPanelProps) {
  const permissions = usePermissions()
  // "?tab=outage" opens the outage tab straight away (the Approvals inbox links here).
  // "?day=2026-11-20" opens the days tab on that day (a dispute or ticket links here).
  const [searchParams] = useSearchParams()
  const linkedDay = /^\d{4}-\d{2}-\d{2}$/.test(searchParams.get('day') ?? '')
    ? (searchParams.get('day') as string)
    : null
  const [tab, setTab] = useState<PanelTab>(searchParams.get('tab') === 'outage' ? 'outage' : 'days')
  const [dayCount, setDayCount] = useState(() => {
    if (!linkedDay) return DAYS_PER_PAGE
    const back = Math.round(
      (new Date(`${watToday()}T12:00:00Z`).getTime() -
        new Date(`${linkedDay}T12:00:00Z`).getTime()) /
        86_400_000
    )
    return Math.min(MAX_DAYS, Math.max(DAYS_PER_PAGE, back + 1))
  })
  const navigate = useNavigate()
  const fillMutation = useDraftReportFromRegistryMutation()
  const [correctionDay, setCorrectionDay] = useState<RegistryDay | null>(null)

  const nowMs = useNow()
  const today = watToday(new Date(nowMs))
  const from = shiftDate(today, -(dayCount - 1))
  const registryQuery = useSiteRegistry(open && site ? site.siteId : undefined, from, today)

  // A customer's own requests, so each day and outage shows what is already open.
  const customerRequests =
    permissions.can('published.read') &&
    (permissions.can('disputes.raise') || permissions.can('tickets.raise'))
  const requestsEnabled = open && Boolean(site) && customerRequests
  const disputesQuery = useDisputes({ siteId: site?.siteId }, { enabled: requestsEnabled })
  const ticketsQuery = useTickets({ siteId: site?.siteId }, { enabled: requestsEnabled })
  const outagesQuery = useRegistryOutages(
    { from, to: today, siteId: site?.siteId, limit: 200 },
    requestsEnabled
  )

  const days = useMemo(
    () => [...(registryQuery.data?.days ?? [])].sort((a, b) => (a.date < b.date ? 1 : -1)),
    [registryQuery.data]
  )
  const events = registryQuery.data?.events
  const waiting = (events ?? []).filter((event) => event.state === 'pending_approval').length

  if (!site) return null

  const canReport = permissions.can('reports.create')
  const yesterday = shiftDate(today, -1)

  // Fills the day's report from the registry, then opens it on Daily reports,
  // which handles today and yesterday.
  async function fillReport(day: RegistryDay) {
    if (!site) return
    try {
      const { created } = await fillMutation.mutateAsync({ siteId: site.siteId, date: day.date })
      toast.success(
        created
          ? 'Report drafted from the registry. Check it and submit.'
          : 'That day already has a report.'
      )
      const which = day.date === today ? 'today' : 'yesterday'
      navigate(`${ROUTES.OPS_DAILY_REPORTS}?day=${which}&site=${site.siteId}`)
    } catch (error) {
      toast.error(error instanceof AuthApiError ? error.message : 'Could not fill the report.')
    }
  }

  const customerView = permissions.can('published.read')
  const canSeeFuel = permissions.can('fuel.read')
  // The outage tab is for Coloplus staff who hold incident access; a customer
  // (published.read, no incidents.read) never gets it.
  const canSeeOutage = permissions.can('incidents.read')
  const canConfigure = permissions.can('sites.configure') || permissions.can('alerts.configure')
  const staffControls = site.generator !== undefined || site.grid !== undefined

  const tabs: { value: PanelTab; label: string }[] = [
    { value: 'days', label: 'Days' },
    { value: 'changes', label: waiting > 0 ? `Changes (${waiting} waiting)` : 'Changes' },
    ...(canSeeOutage ? [{ value: 'outage' as const, label: 'Outage' }] : []),
    ...(canSeeFuel ? [{ value: 'fuel' as const, label: 'Fuel' }] : []),
    ...(canConfigure ? [{ value: 'settings' as const, label: 'Settings' }] : []),
  ]
  const activeTab = tabs.some((item) => item.value === tab) ? tab : 'days'

  return (
    <>
      <SidePanel
        open={open}
        onClose={onClose}
        eyebrow="Uptime Registry"
        title={site.siteName}
        subtitle={`${site.customerSiteCode} · ${site.state}`}
        maxWidth="2xl"
      >
        <div className="flex flex-col gap-5">
          <section
            className="rounded-lg border border-border bg-surface-subtle p-4"
            aria-label="Status now"
          >
            <div className="flex flex-wrap items-center gap-3">
              <RegistryStatusBadge status={site.status} assumed={site.statusBasis === 'assumed'} />
              <span className="text-sm text-text-muted">
                since{' '}
                {new Date(site.statusSince).toLocaleString('en-GB', {
                  hour: '2-digit',
                  minute: '2-digit',
                  day: '2-digit',
                  month: 'short',
                  timeZone: 'Africa/Lagos',
                })}{' '}
                · {formatElapsed(site.statusSince, nowMs)}
              </span>
            </div>
            {site.status === 'down' && site.reason && (
              <p className="mt-2 text-sm text-text">
                {site.reason.component ? `${componentLabel(site.reason.component)} · ` : ''}
                {site.reason.label}
                {site.incident && <span className="text-text-muted"> · {site.incident.label}</span>}
              </p>
            )}
            {staffControls && (
              <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-text-muted">
                Generator {site.generator === 'running' ? 'running' : 'stopped'}
                {site.generator === 'running' && site.generatorSince
                  ? ` for ${formatElapsed(site.generatorSince, nowMs)}`
                  : ''}
                {' · '}Grid {site.grid === 'off' ? 'off' : 'on'}
                {site.fuel && <BasisBadge basis="estimate" />}
              </p>
            )}
            {site.canChange && (
              <div className="mt-3 flex flex-wrap gap-2">
                {site.status === 'up' ? (
                  <Button variant="danger" onClick={() => onRecord('down')}>
                    Mark DOWN
                  </Button>
                ) : (
                  <Button variant="success" onClick={() => onRecord('up')}>
                    Mark UP
                  </Button>
                )}
                {staffControls && (
                  <>
                    <Button variant="outline" onClick={() => onRecord('generator')}>
                      Generator on or off
                    </Button>
                    <Button variant="outline" onClick={() => onRecord('grid')}>
                      Grid on or off
                    </Button>
                  </>
                )}
              </div>
            )}
          </section>

          <Tabs
            aria-label="Site registry sections"
            items={tabs}
            value={activeTab}
            onChange={setTab}
          />

          {activeTab === 'days' && (
            <div className="flex flex-col gap-3">
              <p className="text-sm text-text-muted">
                Each cell is one hour, in Lagos time. UP stays UP until someone records a change.{' '}
                <RegistryStatusBadge status="up" assumed /> means nobody recorded anything, so it is
                assumed and never confirmed.
              </p>
              {registryQuery.isLoading ? (
                <ul className="flex flex-col gap-2">
                  <SkeletonListItems count={3} withBadge={false} />
                </ul>
              ) : registryQuery.isError ? (
                <AlertBanner
                  tone="warning"
                  title="Could not load the record for this site."
                  description="Try again in a moment."
                />
              ) : days.length === 0 ? (
                <p className="rounded-lg border border-border p-4 text-sm text-text-muted">
                  No days to show yet for this period.
                </p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {days.map((day) => (
                    <DayCard
                      key={day.date}
                      day={day}
                      customerView={customerView}
                      nowMs={nowMs}
                      filling={fillMutation.isPending}
                      onFill={
                        canReport &&
                        !day.report &&
                        day.basis === 'live' &&
                        (day.date === today || day.date === yesterday)
                          ? fillReport
                          : undefined
                      }
                      onRequestCorrection={canReport && day.report ? setCorrectionDay : undefined}
                      highlight={day.date === linkedDay}
                      requests={
                        customerRequests && onRequest ? (
                          <DayRequests
                            siteId={site.siteId}
                            siteName={site.siteName}
                            date={day.date}
                            basis={day.basis}
                            reportId={day.report?.id}
                            today={today}
                            outages={outagesOnDay(
                              outagesQuery.data?.outages ?? [],
                              day.date,
                              today
                            )}
                            disputes={disputesQuery.data ?? []}
                            tickets={ticketsQuery.data ?? []}
                            canDispute={permissions.can('disputes.raise')}
                            canAsk={permissions.can('tickets.raise')}
                            onRequest={onRequest}
                          />
                        ) : undefined
                      }
                    />
                  ))}
                </ul>
              )}
              <div>
                <Button
                  variant="outline"
                  onClick={() => setDayCount((count) => count + DAYS_PER_PAGE)}
                >
                  Show earlier days
                </Button>
              </div>
            </div>
          )}

          {activeTab === 'changes' &&
            (registryQuery.isLoading ? (
              <ul className="flex flex-col gap-2">
                <SkeletonListItems count={3} withBadge={false} />
              </ul>
            ) : (
              <RegistryChangeList siteName={site.siteName} events={events ?? []} />
            ))}

          {activeTab === 'outage' && canSeeOutage && (
            <SiteOutageCard
              site={site}
              canManage={permissions.can('incidents.manage')}
              canRecord={permissions.can('incidents.create')}
            />
          )}

          {activeTab === 'fuel' && (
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
                    Worked out from the last delivery or tank reading and the minutes the generator
                    has run.
                    {site.fuel.thresholdLitres !== null &&
                      ` An alert goes out at ${Math.round(site.fuel.thresholdLitres)} L.`}
                  </p>
                </div>
              ) : (
                <p className="rounded-lg border border-border p-4 text-sm text-text-muted">
                  No fuel estimate yet. It needs the agreed litres per hour (Settings) and a
                  delivery or tank reading.
                </p>
              )}
              <div>
                <Button onClick={onOpenFuel}>Open the fuel record</Button>
              </div>
            </div>
          )}

          {activeTab === 'settings' && (
            <div className="flex flex-col gap-6">
              {permissions.can('sites.configure') && (
                <div className="flex flex-col gap-3">
                  <h3 className="text-base font-semibold text-text">Operating values</h3>
                  <SiteOperationsForm
                    siteId={site.siteId}
                    canEditStartDate={permissions.can('sites.configure')}
                  />
                </div>
              )}
              {permissions.can('alerts.configure') && (
                <div className="flex flex-col gap-3">
                  <h3 className="text-base font-semibold text-text">Who gets each alert</h3>
                  <p className="text-sm text-text-muted">
                    Set separately for each alert and each site. The default is the supervisors on
                    the site.
                  </p>
                  {ALERT_KINDS.map((kind) => (
                    <AlertRecipientsCard key={kind} siteId={site.siteId} kind={kind} />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </SidePanel>

      {correctionDay?.report && (
        <RequestRegistryCorrectionDialog
          key={correctionDay.date}
          open
          onClose={() => setCorrectionDay(null)}
          siteName={site.siteName}
          reportId={correctionDay.report.id}
          date={correctionDay.date}
        />
      )}
    </>
  )
}
