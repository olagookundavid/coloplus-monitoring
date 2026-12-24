import { Link } from 'react-router-dom'

import { registrySitePath } from '../../constants'
import type { RegistryBoardSite } from '../../types'
import {
  boardTodaySpans,
  clockOrDateWAT,
  componentLabel,
  formatMinutesTotal,
  pendingIsStale,
  readingKindWord,
  todayWords,
  watToday,
} from '../../utils'
import { BasisBadge, Button, RowActions, StatusBadge, type Column, type RowAction } from '../ui'
import type { RegistryEventKind } from './RegistryEventPanel'
import type { PendingFlowMode } from './RegistryPendingPanel'
import { RegistryStatusBadge } from './RegistryStatusBadge'
import { TimelineBar } from './UptimeTimeline'

export interface RegistryBoardColumnOptions {
  /** True when the person holds registry.detail: the generator, grid, fuel
      and power columns are shown. Decided by permission, never by role. */
  canSeeDetail: boolean
  /** True for Coloplus staff (not the customer's people): internal wording
      such as "No change recorded today" is for them only. */
  isStaff: boolean
  can: (permission: string | string[]) => boolean
  onRecord: (kind: RegistryEventKind, site: RegistryBoardSite) => void
  /** Marks a site pending confirmation, or confirms a pending one as DOWN. */
  onPending: (mode: PendingFlowMode, site: RegistryBoardSite) => void
  /** Opens "Change power mode": which source is running the site now. */
  onChangePowerMode: (site: RegistryBoardSite) => void
  /** Opens "Add a past outage": an outage that is already over (DECISIONS 093). */
  onAddPastOutage: (site: RegistryBoardSite) => void
  onOpenFuel: (site: RegistryBoardSite) => void
  /** "Site is up": a check-in (DECISIONS 106), staff only. */
  onCheckin: (site: RegistryBoardSite) => void
  /** Opens the site on its "Who is emailed" tab. */
  onOpenEmails: (site: RegistryBoardSite) => void
  onReportFault: () => void
  onPlanMaintenance: () => void
  /** The current time, so elapsed times are not worked out while rendering. */
  nowMs: number
}

const SUB = 'mt-0.5 text-xs text-text-muted'

// The board's columns (spec section 8). One place builds them so the page
// stays about layout; the first column names the row and opens the site panel
// through a real link, since every row also carries status actions.
export function buildRegistryBoardColumns(
  options: RegistryBoardColumnOptions
): Column<RegistryBoardSite>[] {
  const {
    canSeeDetail,
    isStaff,
    can,
    onRecord,
    onPending,
    onChangePowerMode,
    onAddPastOutage,
    onOpenFuel,
    onCheckin,
    onOpenEmails,
    onReportFault,
    onPlanMaintenance,
    nowMs,
  } = options

  const columns: Column<RegistryBoardSite>[] = [
    {
      header: 'Site',
      accessor: (site) => site.siteName,
      cell: (site) => (
        <div className="min-w-40">
          <Link
            to={registrySitePath(site.siteId)}
            className="font-medium text-text hover:text-primary-700 hover:underline"
          >
            {site.siteName}
          </Link>
          <p className={SUB}>
            {site.tenantId} · {site.state}
          </p>
        </div>
      ),
    },
    {
      header: 'Status now',
      accessor: (site) => site.status,
      cell: (site) => (
        <div className="min-w-48">
          <RegistryStatusBadge
            status={site.status}
            className={
              site.status === 'pending_confirmation' &&
              site.statusSince &&
              pendingIsStale(site.statusSince, nowMs)
                ? 'ring-2 ring-warning-700'
                : ''
            }
          />
          {/* An UP site is described by today, never by how long ago it last
              changed ("up since two weeks ago" reads as a record nobody looks at). */}
          {todayWords(site, nowMs) && <p className={SUB}>{todayWords(site, nowMs)}</p>}
          {/* Staff only (DECISIONS 106): where the site was last checked in to. */}
          {isStaff &&
            (site.checkinDueAt && Date.parse(site.checkinDueAt) < nowMs ? (
              <p className="mt-0.5 text-xs font-semibold text-warning-700">
                Update overdue · checked in to{' '}
                {clockOrDateWAT(site.trackedUntil ?? site.checkinDueAt, nowMs)}
              </p>
            ) : site.trackedUntil ? (
              <p className={SUB}>Checked in to {clockOrDateWAT(site.trackedUntil, nowMs)}</p>
            ) : null)}
          {site.status === 'pending_confirmation' && (
            <p
              className={
                site.statusSince && pendingIsStale(site.statusSince, nowMs)
                  ? 'mt-0.5 text-xs font-semibold text-warning-700'
                  : SUB
              }
            >
              {site.statusSince && pendingIsStale(site.statusSince, nowMs)
                ? 'Waiting a long time: confirm it as DOWN or mark it UP'
                : 'Not confirmed yet. Counted as UP until it is'}
            </p>
          )}
          {site.status === 'down' && site.reason && (
            <p className={SUB}>
              {site.reason.component ? `${componentLabel(site.reason.component)} · ` : ''}
              {site.reason.label}
              {site.incident ? ` · ${site.incident.label}` : ''}
            </p>
          )}
          {site.status === 'down' && !site.reason && site.incident && (
            <p className={SUB}>{site.incident.label}</p>
          )}
          {site.pendingEntries > 0 && (
            <p className={SUB}>
              {site.pendingEntries} {site.pendingEntries === 1 ? 'change' : 'changes'} awaiting
              approval
            </p>
          )}
        </div>
      ),
    },
  ]

  if (canSeeDetail) {
    columns.push(
      {
        header: 'Generator · Grid',
        accessor: (site) => site.generator ?? '',
        cell: (site) => (
          <div className="min-w-36">
            {site.generator === 'running' ? (
              <>
                <StatusBadge label="Generator running" tone="warning" />
                {site.generatorSince && (
                  <p className={SUB}>since {clockOrDateWAT(site.generatorSince, nowMs)}</p>
                )}
              </>
            ) : site.generator === 'stopped' ? (
              <span className="text-sm text-text-muted">Generator stopped</span>
            ) : (
              <span className="text-sm text-text-muted">—</span>
            )}
            <p className={SUB}>
              {site.grid === 'on' ? 'Grid on' : site.grid === 'off' ? 'Grid off' : 'Grid —'}
            </p>
            {site.powerMode && (
              <p className="mt-1">
                <StatusBadge label={`Power: ${site.powerMode.label}`} tone="info" />
              </p>
            )}
          </div>
        ),
      },
      {
        header: 'Fuel',
        accessor: (site) => site.fuel?.litres ?? '',
        cell: (site) =>
          site.fuel && site.fuel.litres !== null ? (
            <div className="min-w-40">
              <p className="text-sm text-text">
                Est. {Math.round(site.fuel.litres)} L
                {site.fuel.hoursLeft !== null && ` · ${Math.round(site.fuel.hoursLeft)} h left`}
              </p>
              <div className="mt-0.5 flex flex-wrap items-center gap-2">
                <BasisBadge basis="estimate" />
                {site.fuel.low && <StatusBadge label="Low" tone="danger" />}
              </div>
            </div>
          ) : can('sites.configure') ? (
            <Link
              to={`${registrySitePath(site.siteId)}?tab=settings`}
              className="text-sm font-medium text-primary-700 hover:underline"
            >
              Set a fuel rate
            </Link>
          ) : can('fuel.configure') ? (
            // Fuel settings without the rest of the site's settings (DECISIONS 100).
            <Link
              to={`${registrySitePath(site.siteId)}?tab=fuel`}
              className="text-sm font-medium text-primary-700 hover:underline"
            >
              Set a fuel rate
            </Link>
          ) : (
            <span className="text-sm text-text-muted">—</span>
          ),
      },
      {
        header: 'Power (latest reading)',
        accessor: (site) => site.power?.kw ?? '',
        cell: (site) =>
          site.status === 'down' ? (
            <div>
              <span className="text-sm text-text-muted">—</span>
              <p className={SUB}>No supply while DOWN</p>
            </div>
          ) : site.power && site.power.kw !== null && site.power.amps !== null ? (
            <div className="min-w-32">
              <span className="text-sm text-text">{site.power.kw.toFixed(2)} kW</span>
              <p className={SUB}>
                {site.power.amps.toFixed(2)} A · {readingKindWord(site.power.intervalMinutes)}{' '}
                reading
              </p>
            </div>
          ) : (
            <div>
              <span className="text-sm text-text-muted">—</span>
              <p className={SUB}>No reading yet</p>
            </div>
          ),
      }
    )
  }

  columns.push({
    header: 'Today',
    accessor: (site) => site.today.downtimeMinutes,
    cell: (site) => (
      <div className="min-w-44">
        <div className="mb-1.5" title="Today from midnight to now">
          <TimelineBar
            spans={boardTodaySpans(site.todayStatus)}
            date={watToday(new Date(nowMs))}
            nowMs={nowMs}
            size="xs"
          />
        </div>
        <p className="text-sm text-text">
          {formatMinutesTotal(site.today.downtimeMinutes)} down · {site.today.outages}{' '}
          {site.today.outages === 1 ? 'outage' : 'outages'}
        </p>
        <p className={SUB}>
          MTTR {site.today.mttrMinutes === null ? '—' : formatMinutesTotal(site.today.mttrMinutes)}
        </p>
        {!isStaff && site.live && <p className={SUB}>Live · not final yet</p>}
      </div>
    ),
  })

  // Inline solid Mark DOWN / Mark UP is the owner-approved exception to the
  // "row actions live in the menu" rule (§4): changing status is this
  // screen's core job. Everything else stays in the row menu.
  const needsActions = (site: RegistryBoardSite) => site.canChange || rowActionsFor(site).length > 0

  function rowActionsFor(site: RegistryBoardSite): RowAction[] {
    const actions: RowAction[] = []
    if (site.canChange && canSeeDetail) {
      actions.push({ label: 'Change power mode', onClick: () => onChangePowerMode(site) })
    }
    if (site.canChange && isStaff && site.status === 'up') {
      actions.push({ label: 'Site is up (check in)', onClick: () => onCheckin(site) })
    }
    if (site.canChange) {
      actions.push({ label: 'Add a past outage', onClick: () => onAddPastOutage(site) })
    }
    if (can('fuel.record')) {
      actions.push({ label: 'Add fuel or tank reading', onClick: () => onOpenFuel(site) })
    }
    if (can('incidents.create')) {
      actions.push({ label: 'Report a fault', onClick: onReportFault })
    }
    if (can('maintenance.request')) {
      actions.push({ label: 'Plan maintenance', onClick: onPlanMaintenance })
    }
    if (can('alerts.configure')) {
      actions.push({ label: 'Who is emailed', onClick: () => onOpenEmails(site) })
    }
    return actions
  }

  columns.push({
    header: 'Action',
    accessor: () => null,
    align: 'right',
    cell: (site) =>
      needsActions(site) ? (
        <div className="flex items-center justify-end gap-2">
          {site.canChange && site.status === 'up' && (
            <>
              <Button variant="danger" onClick={() => onRecord('down', site)}>
                Mark DOWN
              </Button>
              <Button variant="outline" onClick={() => onPending('mark', site)}>
                Mark pending
              </Button>
            </>
          )}
          {site.canChange && site.status === 'pending_confirmation' && (
            <Button variant="danger" onClick={() => onPending('confirm', site)}>
              Confirm DOWN
            </Button>
          )}
          {site.canChange && site.status !== 'up' && (
            <Button variant="success" onClick={() => onRecord('up', site)}>
              Mark UP
            </Button>
          )}
          {rowActionsFor(site).length > 0 && (
            <RowActions actions={rowActionsFor(site)} label={`More actions for ${site.siteName}`} />
          )}
        </div>
      ) : null,
  })

  return columns
}
