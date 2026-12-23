import { useEffect, useMemo, useState } from 'react'
import {
  BoltIcon,
  CheckCircleIcon,
  ClockIcon,
  ExclamationTriangleIcon,
  FireIcon,
  SignalIcon,
} from '@heroicons/react/24/outline'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'

import {
  buildRegistryBoardColumns,
  CreateTicketModal,
  DashboardPageHeader,
  FuelPanel,
  LogIncidentModal,
  PastReports,
  RaiseDisputeModal,
  PastOutagePanel,
  PowerModePanel,
  RegistryEventPanel,
  RegistryPendingPanel,
  RegistryOutagesTab,
  RequestMaintenanceModal,
  SiteRegistryPanel,
  StatCard,
  type PendingFlowMode,
  type RegistryEventKind,
  type RequestChoice,
} from '../../components/dashboard'
import { SkeletonStatCards } from '../../components/skeletons'
import { AlertBanner, Button, DataTable, StatusBadge, Tabs, type Column } from '../../components/ui'
import { ROUTES } from '../../constants'
import { useNow, usePermissions, useRegistryBoard } from '../../hooks'
import type { AcceptanceStage, AwaitingAcceptanceSite, RegistryBoardSite } from '../../types'
import { acceptanceStageLabel, formatMinutesTotal, formatTimeWAT } from '../../utils'

/** DOWN first, then what is waiting to be confirmed, then UP. */
function statusRank(status: RegistryBoardSite['status']): number {
  return status === 'down' ? 0 : status === 'pending_confirmation' ? 1 : 2
}

const NO_SITES: RegistryBoardSite[] = []
const NO_AWAITING: AwaitingAcceptanceSite[] = []

type RegistryTab = 'board' | 'outages' | 'past' | 'acceptance'
type TileFilter = 'up' | 'down' | 'unconfirmed' | 'generator' | 'lowfuel' | 'pending'

interface PendingFlowState {
  mode: PendingFlowMode
  siteId: string
}

interface EventFormState {
  kind: RegistryEventKind
  siteId: string
}

const ACCEPTANCE_COLUMNS: Column<AwaitingAcceptanceSite>[] = [
  {
    header: 'Site',
    accessor: (site) => site.siteName,
    cell: (site) => <span className="font-medium text-text">{site.siteName}</span>,
  },
  {
    header: 'Stage',
    accessor: (site) => site.stage,
    cell: (site) => {
      const { label, tone } = acceptanceStageLabel(site.stage as AcceptanceStage)
      return <StatusBadge label={label} tone={tone} />
    },
  },
]

interface TileProps {
  label: string
  value: string | number
  icon: typeof SignalIcon
  caption?: string
  active?: boolean
  onClick?: () => void
}

// A summary tile; the ones that count sites are buttons that filter the board.
function Tile({ label, value, icon, caption, active = false, onClick }: TileProps) {
  const card = <StatCard label={label} value={value} icon={icon} caption={caption} />
  if (!onClick) return card
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={`${label}: ${value}. ${active ? 'Showing only these sites. Press to show every site.' : 'Press to show only these sites.'}`}
      className={`flex min-h-11 min-w-0 cursor-pointer rounded-lg text-left transition-shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${active ? 'ring-2 ring-primary' : ''}`}
    >
      {card}
    </button>
  )
}

// The Uptime Registry: the first screen every role sees. Whether each site is
// UP or DOWN right now, since when and why, and a way into the record of
// every day. Generator, grid, fuel and power come to whoever holds
// registry.detail (the customer too, DECISIONS 087); what is Coloplus's own
// (notes, who entered what, tracking) is never sent to a customer.
export function UptimeRegistry() {
  const permissions = usePermissions()
  const navigate = useNavigate()
  const { siteId: selectedSiteId } = useParams<{ siteId?: string }>()
  // "?tab=past" opens the Past reports tab straight away.
  const [searchParams] = useSearchParams()

  const boardQuery = useRegistryBoard()
  const board = boardQuery.data
  const sites = board?.sites ?? NO_SITES
  const awaiting = board?.awaitingAcceptance ?? NO_AWAITING
  // The generator, grid, fuel and power columns, cards and strips are shown
  // to anyone who holds registry.detail (every role does by default, the
  // customer's people too); what a person may change is decided by canChange
  // on each site. Staff-only wording (the customer's people never see it) keys
  // off published.read, the permission only the customer's people hold.
  const canSeeDetail = permissions.can('registry.detail')
  const isStaff = !permissions.can('published.read')

  const [tab, setTab] = useState<RegistryTab>(searchParams.get('tab') === 'past' ? 'past' : 'board')
  const [filter, setFilter] = useState<TileFilter | null>(null)
  const [eventForm, setEventForm] = useState<EventFormState | null>(null)
  // "Mark pending" and "Confirm DOWN": a site's pending confirmation (DECISIONS 088).
  const [pendingFlow, setPendingFlow] = useState<PendingFlowState | null>(null)
  // "Change power mode" for one site; keyed by formSeq like the event form.
  const [powerSiteId, setPowerSiteId] = useState<string | null>(null)
  // "Add a past outage" for one site (DECISIONS 093); keyed by formSeq too.
  const [pastSiteId, setPastSiteId] = useState<string | null>(null)
  // Each open of the form gets its own number, so the form mounts fresh and
  // makes its own client_key.
  const [formSeq, setFormSeq] = useState(0)
  const nowMs = useNow()
  const [fuelSiteId, setFuelSiteId] = useState<string | null>(null)
  const [faultOpen, setFaultOpen] = useState(false)
  const [maintenanceOpen, setMaintenanceOpen] = useState(false)
  // A customer's dispute or question, picked from a day or an outage.
  const [request, setRequest] = useState<RequestChoice | null>(null)

  // DOWN sites first, the longest-down at the top; then UP sites by name.
  const ordered = useMemo(
    () =>
      [...sites].sort((a, b) => {
        if (statusRank(a.status) !== statusRank(b.status)) {
          return statusRank(a.status) - statusRank(b.status)
        }
        if (a.status === 'down') {
          return new Date(a.statusSince ?? 0).getTime() - new Date(b.statusSince ?? 0).getTime()
        }
        return a.siteName.localeCompare(b.siteName)
      }),
    [sites]
  )

  const pendingTotal = sites.reduce((sum, site) => sum + site.pendingEntries, 0)
  const canApprove = permissions.can('registry.approve')

  const visible = useMemo(() => {
    switch (filter) {
      case 'up':
        return ordered.filter((site) => site.status === 'up')
      case 'down':
        return ordered.filter((site) => site.status === 'down')
      case 'unconfirmed':
        return ordered.filter((site) => site.status === 'pending_confirmation')
      case 'generator':
        return ordered.filter((site) => site.generator === 'running')
      case 'lowfuel':
        return ordered.filter((site) => site.fuel?.low)
      case 'pending':
        return ordered.filter((site) => site.pendingEntries > 0)
      default:
        return ordered
    }
  }, [ordered, filter])

  const selectedSite = selectedSiteId
    ? (sites.find((site) => site.siteId === selectedSiteId) ?? null)
    : null
  const formSite = eventForm
    ? (sites.find((site) => site.siteId === eventForm.siteId) ?? null)
    : null
  const pendingSite = pendingFlow
    ? (sites.find((site) => site.siteId === pendingFlow.siteId) ?? null)
    : null
  const powerSite = powerSiteId ? (sites.find((site) => site.siteId === powerSiteId) ?? null) : null
  const pastSite = pastSiteId ? (sites.find((site) => site.siteId === pastSiteId) ?? null) : null
  const fuelSite = fuelSiteId ? (sites.find((site) => site.siteId === fuelSiteId) ?? null) : null

  // A stale or mistyped site id in the URL goes back to the board rather than
  // leaving an empty panel open.
  useEffect(() => {
    if (selectedSiteId && !boardQuery.isLoading && board && !selectedSite) {
      navigate(ROUTES.UPTIME_REGISTRY, { replace: true })
    }
  }, [selectedSiteId, boardQuery.isLoading, board, selectedSite, navigate])

  function openEventForm(kind: RegistryEventKind, siteId: string) {
    setFormSeq((seq) => seq + 1)
    setEventForm({ kind, siteId })
  }

  function openPending(mode: PendingFlowMode, siteId: string) {
    setFormSeq((seq) => seq + 1)
    setPendingFlow({ mode, siteId })
  }

  function openPowerMode(siteId: string) {
    setFormSeq((seq) => seq + 1)
    setPowerSiteId(siteId)
  }

  function openPastOutage(siteId: string) {
    setFormSeq((seq) => seq + 1)
    setPastSiteId(siteId)
  }

  function toggleFilter(next: TileFilter) {
    setFilter((current) => (current === next ? null : next))
    setTab('board')
  }

  const columns = buildRegistryBoardColumns({
    canSeeDetail,
    isStaff,
    can: permissions.can,
    onRecord: (kind, site) => openEventForm(kind, site.siteId),
    onPending: (mode, site) => openPending(mode, site.siteId),
    onChangePowerMode: (site) => openPowerMode(site.siteId),
    onAddPastOutage: (site) => openPastOutage(site.siteId),
    onOpenFuel: (site) => setFuelSiteId(site.siteId),
    onOpenEmails: (site) => navigate(`${ROUTES.UPTIME_REGISTRY}/${site.siteId}?tab=emails`),
    onReportFault: () => setFaultOpen(true),
    onPlanMaintenance: () => setMaintenanceOpen(true),
    nowMs,
  })

  const tabs: { value: RegistryTab; label: string }[] = [
    { value: 'board', label: 'Board' },
    { value: 'outages', label: 'Outages' },
    { value: 'past', label: 'Past reports' },
    ...(awaiting.length > 0
      ? [{ value: 'acceptance' as const, label: `Awaiting acceptance (${awaiting.length})` }]
      : []),
  ]

  return (
    <div className="flex flex-col gap-6">
      <DashboardPageHeader
        eyebrow="Live operations"
        title="Uptime Registry"
        subtitle="Whether each of your sites is up or down right now, and the record of every day."
        actions={
          canApprove && pendingTotal > 0 ? (
            <Button
              variant={filter === 'pending' ? 'primary' : 'outline'}
              icon={ClockIcon}
              onClick={() => toggleFilter('pending')}
            >
              Awaiting approval ({pendingTotal})
            </Button>
          ) : undefined
        }
      />

      {board && (
        <p className="inline-flex flex-wrap items-center gap-1.5 text-sm text-text-muted">
          <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
          Live · as of {formatTimeWAT(board.asOf)} WAT · refreshes every 30 s
        </p>
      )}

      {boardQuery.isError && (
        <AlertBanner
          tone="warning"
          icon={ExclamationTriangleIcon}
          title="Could not load the Uptime Registry."
          description="The last figures stay on screen until it loads again. Try refreshing the page."
        />
      )}

      {boardQuery.isLoading ? (
        <SkeletonStatCards count={5} />
      ) : board ? (
        <div
          className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${canSeeDetail ? 'lg:grid-cols-3 xl:grid-cols-6' : 'lg:grid-cols-4'}`}
        >
          <Tile
            label="Sites UP"
            value={board.summary.up}
            icon={CheckCircleIcon}
            active={filter === 'up'}
            onClick={() => toggleFilter('up')}
          />
          <Tile
            label="Sites DOWN"
            value={board.summary.down}
            icon={ExclamationTriangleIcon}
            active={filter === 'down'}
            onClick={() => toggleFilter('down')}
          />
          <Tile
            label="Pending confirmation"
            value={board.summary.pendingConfirmation}
            icon={ClockIcon}
            caption="Counted as UP until confirmed"
            active={filter === 'unconfirmed'}
            onClick={() => toggleFilter('unconfirmed')}
          />
          {canSeeDetail && (
            <>
              <Tile
                label="Generators running"
                value={board.summary.generatorsRunning ?? 0}
                icon={BoltIcon}
                active={filter === 'generator'}
                onClick={() => toggleFilter('generator')}
              />
              <Tile
                label="Low fuel"
                value={board.summary.lowFuel ?? 0}
                icon={FireIcon}
                caption="Estimate"
                active={filter === 'lowfuel'}
                onClick={() => toggleFilter('lowfuel')}
              />
            </>
          )}
          <Tile
            label="Downtime today"
            value={formatMinutesTotal(board.summary.downtimeMinutesToday)}
            icon={ClockIcon}
            caption={isStaff ? undefined : 'Live · not final yet'}
          />
        </div>
      ) : null}

      <Tabs<RegistryTab>
        aria-label="Uptime Registry sections"
        items={tabs}
        value={tab}
        onChange={setTab}
      />

      {tab === 'board' && (
        <>
          {filter && (
            <p className="text-sm text-text-muted">
              Showing {visible.length} of {sites.length} sites.{' '}
              <button
                type="button"
                onClick={() => setFilter(null)}
                className="cursor-pointer font-medium text-primary hover:underline"
              >
                Show every site
              </button>
            </p>
          )}
          <DataTable
            data={visible}
            columns={columns}
            getRowId={(site) => site.siteId}
            loading={boardQuery.isLoading}
            pageSize={25}
            searchPlaceholder="Search site name or code..."
            emptyMessage={
              sites.length === 0
                ? 'You have no sites yet. An administrator or supervisor assigns sites from Users or Sites.'
                : 'No sites match this filter.'
            }
          />
        </>
      )}

      {tab === 'outages' && <RegistryOutagesTab sites={ordered} onRequest={setRequest} />}

      {tab === 'past' && (
        <PastReports
          sites={ordered}
          canSeeDetail={canSeeDetail}
          onRequest={setRequest}
          onOpenSite={(siteId, options) => {
            const query = new URLSearchParams()
            if (options?.day) query.set('day', options.day)
            if (options?.tab) query.set('tab', options.tab)
            const suffix = query.size > 0 ? `?${query.toString()}` : ''
            navigate(`${ROUTES.UPTIME_REGISTRY}/${siteId}${suffix}`)
          }}
          nowMs={nowMs}
        />
      )}

      {tab === 'acceptance' && (
        <DataTable
          data={awaiting}
          columns={ACCEPTANCE_COLUMNS}
          getRowId={(site) => site.siteId}
          searchable={false}
          paginated={false}
          emptyMessage="No sites are waiting for acceptance."
        />
      )}

      <SiteRegistryPanel
        // A new site opens a fresh panel, so a link's ?tab= and ?day= are read again.
        key={selectedSiteId ?? 'closed'}
        site={selectedSite}
        open={selectedSite !== null}
        onClose={() => navigate(ROUTES.UPTIME_REGISTRY)}
        onRecord={(kind) => selectedSite && openEventForm(kind, selectedSite.siteId)}
        onPending={(mode) => selectedSite && openPending(mode, selectedSite.siteId)}
        onChangePowerMode={() => selectedSite && openPowerMode(selectedSite.siteId)}
        onAddPastOutage={() => selectedSite && openPastOutage(selectedSite.siteId)}
        onOpenFuel={() => selectedSite && setFuelSiteId(selectedSite.siteId)}
        onRequest={setRequest}
      />

      {eventForm && formSite && (
        <RegistryEventPanel
          key={formSeq}
          kind={eventForm.kind}
          site={formSite}
          onClose={() => setEventForm(null)}
        />
      )}

      {pendingFlow && pendingSite && (
        <RegistryPendingPanel
          key={`pending-${formSeq}`}
          mode={pendingFlow.mode}
          site={pendingSite}
          onClose={() => setPendingFlow(null)}
        />
      )}

      {powerSite && (
        <PowerModePanel
          key={`power-${formSeq}`}
          site={powerSite}
          onClose={() => setPowerSiteId(null)}
        />
      )}

      {pastSite && (
        <PastOutagePanel
          key={`past-${formSeq}`}
          site={pastSite}
          onClose={() => setPastSiteId(null)}
        />
      )}

      {fuelSite && (
        <FuelPanel
          open
          onClose={() => setFuelSiteId(null)}
          siteId={fuelSite.siteId}
          siteName={fuelSite.siteName}
        />
      )}

      {request?.kind === 'dispute' && (
        <RaiseDisputeModal open onClose={() => setRequest(null)} target={request.target} />
      )}
      {request?.kind === 'ticket' && (
        <CreateTicketModal open onClose={() => setRequest(null)} target={request.target} />
      )}
      <LogIncidentModal open={faultOpen} onClose={() => setFaultOpen(false)} />
      <RequestMaintenanceModal open={maintenanceOpen} onClose={() => setMaintenanceOpen(false)} />
    </div>
  )
}
