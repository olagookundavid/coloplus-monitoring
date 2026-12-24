import { useMemo, useState } from 'react'
import {
  ExclamationTriangleIcon,
  MapPinIcon,
  QuestionMarkCircleIcon,
} from '@heroicons/react/24/outline'
import { Link, useNavigate } from 'react-router-dom'

import { DashboardPageHeader, StatCard, useRegistryFlows } from '../../components/dashboard'
import { FuelIcon } from '../../components/icons'
import { SkeletonStatCards } from '../../components/skeletons'
import {
  AlertBanner,
  BasisBadge,
  DataTable,
  RowActions,
  SegmentedToggle,
  StatusBadge,
  type Column,
  type RowAction,
} from '../../components/ui'
import { registrySitePath } from '../../constants'
import { usePermissions, useRegistryBoard } from '../../hooks'
import type { RegistryBoardSite } from '../../types'
import { formatTimeWAT } from '../../utils'

const NO_SITES: RegistryBoardSite[] = []
const SUB = 'mt-0.5 text-xs text-text-muted'

type DieselFilter = 'all' | 'low'

function fuelTabPath(siteId: string): string {
  return `${registrySitePath(siteId)}?tab=fuel`
}

function hasEstimate(site: RegistryBoardSite): boolean {
  return Boolean(site.fuel && site.fuel.litres !== null)
}

/** Low first; then the fewest hours left; sites with no estimate last, by name. */
function compareSites(a: RegistryBoardSite, b: RegistryBoardSite): number {
  const lowA = a.fuel?.low ? 0 : 1
  const lowB = b.fuel?.low ? 0 : 1
  if (lowA !== lowB) return lowA - lowB
  const estA = hasEstimate(a) ? 0 : 1
  const estB = hasEstimate(b) ? 0 : 1
  if (estA !== estB) return estA - estB
  const hoursA = a.fuel?.hoursLeft ?? Number.POSITIVE_INFINITY
  const hoursB = b.fuel?.hoursLeft ?? Number.POSITIVE_INFINITY
  if (hoursA !== hoursB) return hoursA - hoursB
  return a.siteName.localeCompare(b.siteName)
}

// Diesel across every site the person can see (DECISIONS 100): the estimate,
// hours left, the low-diesel threshold and whether the tank is low, from the
// registry board (`fuel` on each row; there is no portfolio fuel endpoint), and
// the fuel record of any site one tap away.
export function Diesel() {
  const { can } = usePermissions()
  const navigate = useNavigate()
  const canRecord = can('fuel.record')
  const canConfigure = can(['fuel.configure', 'sites.configure'])
  // The board sends fuel only to those who hold registry.detail.
  const canSeeDetail = can('registry.detail')

  const boardQuery = useRegistryBoard()
  const board = boardQuery.data
  const sites = board?.sites ?? NO_SITES
  const { flows, element: flowsElement } = useRegistryFlows(sites)
  const [filter, setFilter] = useState<DieselFilter>('all')

  const ordered = useMemo(() => [...sites].sort(compareSites), [sites])
  const visible = useMemo(
    () => (filter === 'low' ? ordered.filter((site) => site.fuel?.low) : ordered),
    [ordered, filter]
  )
  const lowCount = sites.filter((site) => site.fuel?.low).length
  const noEstimateCount = sites.filter((site) => !hasEstimate(site)).length

  const columns = useMemo<Column<RegistryBoardSite>[]>(() => {
    const list: Column<RegistryBoardSite>[] = [
      {
        header: 'Site',
        accessor: (site) => site.siteName,
        cell: (site) => (
          <div className="min-w-40">
            <Link
              to={fuelTabPath(site.siteId)}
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
        header: 'Estimated diesel',
        accessor: (site) => site.fuel?.litres ?? null,
        sortable: true,
        sortValue: (site) => site.fuel?.litres ?? Number.POSITIVE_INFINITY,
        cell: (site) =>
          site.fuel && site.fuel.litres !== null ? (
            <div className="min-w-32">
              <p className="text-sm text-text">{Math.round(site.fuel.litres).toLocaleString()} L</p>
              <BasisBadge basis="estimated" className="mt-0.5" />
            </div>
          ) : (
            <div className="min-w-40">
              <span className="text-sm text-text-muted">No estimate yet</span>
              {canConfigure ? (
                <p className="mt-0.5 text-xs">
                  <Link
                    to={fuelTabPath(site.siteId)}
                    className="font-medium text-primary-700 hover:underline"
                  >
                    Set the fuel settings
                  </Link>
                </p>
              ) : (
                <p className={SUB}>Needs a fuel rate and a delivery or reading</p>
              )}
            </div>
          ),
      },
      {
        header: 'Hours left',
        accessor: (site) => site.fuel?.hoursLeft ?? null,
        sortable: true,
        sortValue: (site) => site.fuel?.hoursLeft ?? Number.POSITIVE_INFINITY,
        cell: (site) =>
          site.fuel && site.fuel.hoursLeft !== null ? (
            <span className="text-sm text-text">
              {Math.round(site.fuel.hoursLeft).toLocaleString()} h
            </span>
          ) : (
            <span className="text-sm text-text-muted">—</span>
          ),
      },
      {
        header: 'Low-diesel threshold',
        accessor: (site) => site.fuel?.thresholdLitres ?? null,
        cell: (site) =>
          !site.fuel ? (
            <span className="text-sm text-text-muted">—</span>
          ) : site.fuel.thresholdLitres !== null ? (
            <span className="text-sm text-text">
              {Math.round(site.fuel.thresholdLitres).toLocaleString()} L
            </span>
          ) : (
            <span className="text-sm text-text-muted">Not set</span>
          ),
      },
      {
        header: 'Tank',
        accessor: (site) => (site.fuel?.low ? 'Low' : site.fuel ? 'Not low' : ''),
        cell: (site) =>
          site.fuel?.low ? (
            <StatusBadge label="Low" tone="danger" />
          ) : hasEstimate(site) ? (
            <StatusBadge label="Not low" tone="neutral" />
          ) : (
            <span className="text-sm text-text-muted">—</span>
          ),
      },
    ]
    if (canRecord) {
      list.push({
        header: 'Actions',
        accessor: () => null,
        align: 'right',
        cell: (site) => {
          const actions: RowAction[] = [
            {
              label: 'Record delivery or tank reading',
              icon: FuelIcon,
              onClick: () => flows.fuel(site.siteId),
            },
            ...(canConfigure
              ? [{ label: 'Fuel settings', onClick: () => navigate(fuelTabPath(site.siteId)) }]
              : []),
          ]
          return <RowActions actions={actions} label={`Fuel actions for ${site.siteName}`} />
        },
      })
    }
    return list
  }, [canRecord, canConfigure, flows, navigate])

  return (
    <div className="flex flex-col gap-6">
      <DashboardPageHeader
        eyebrow="Fuel across sites"
        title="Diesel"
        subtitle="How much diesel each of your sites has left, as estimated, with the ones running low first."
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
          title="Could not load the sites."
          description="The last figures stay on screen until they load again. Try refreshing the page."
        />
      )}

      {!canSeeDetail && (
        <AlertBanner
          tone="info"
          title="Fuel figures are not part of your access."
          description="An administrator can add the site detail permission under Settings, Roles and access."
        />
      )}

      {boardQuery.isLoading ? (
        <SkeletonStatCards count={3} />
      ) : board ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Sites" value={sites.length} icon={MapPinIcon} />
          <StatCard
            label="Low on diesel"
            value={lowCount}
            icon={FuelIcon}
            caption="From the estimate"
          />
          <StatCard
            label="No estimate yet"
            value={noEstimateCount}
            icon={QuestionMarkCircleIcon}
            caption="Needs a fuel rate and a delivery or reading"
          />
        </div>
      ) : null}

      {board && sites.length > 0 && noEstimateCount === sites.length && canSeeDetail && (
        <AlertBanner
          tone="info"
          title="No site has a diesel estimate yet."
          description={
            canConfigure
              ? 'Open a site, set its litres per running hour under Fuel settings on its Fuel tab, then record a delivery or tank reading. The estimate starts from there.'
              : 'A site needs its litres per running hour and a delivery or tank reading before it has an estimate.'
          }
        />
      )}

      <DataTable
        data={visible}
        columns={columns}
        getRowId={(site) => site.siteId}
        getRowHref={canRecord ? undefined : (site) => fuelTabPath(site.siteId)}
        loading={boardQuery.isLoading}
        pageSize={25}
        searchPlaceholder="Search site name..."
        headerActions={
          <div className="w-full sm:w-64">
            <SegmentedToggle<DieselFilter>
              aria-label="Which sites to show"
              options={[
                { value: 'all', label: 'Every site' },
                { value: 'low', label: `Low only (${lowCount})` },
              ]}
              value={filter}
              onChange={setFilter}
            />
          </div>
        }
        emptyMessage={
          sites.length === 0
            ? 'You have no sites yet. Sites show here once you are given access to them.'
            : filter === 'low'
              ? 'No site is low on diesel right now. Choose "Every site" to see them all.'
              : 'No sites match this search.'
        }
      />

      {flowsElement}
    </div>
  )
}
