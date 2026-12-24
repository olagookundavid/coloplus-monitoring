import { useMemo, useState } from 'react'
import {
  CheckBadgeIcon,
  ClockIcon,
  ExclamationTriangleIcon,
  ShieldCheckIcon,
} from '@heroicons/react/24/outline'
import { Link } from 'react-router-dom'

import { DashboardPageHeader, StatCard } from '../../components/dashboard'
import { SkeletonStatCards } from '../../components/skeletons'
import { AlertBanner, ChoiceGroup, DataTable, type Column } from '../../components/ui'
import { registrySitePath } from '../../constants'
import { useCompliance, useNow } from '../../hooks'
import { AuthApiError } from '../../services'
import type { SiteCompliance } from '../../types'
import { clockOrDateWAT, formatPercent, shiftDate, watToday } from '../../utils'

type Range = 'today' | 'week' | 'month'

const RANGES: { value: Range; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'Last 7 days' },
  { value: 'month', label: 'Last 30 days' },
]

const NO_SITES: SiteCompliance[] = []

function hoursWord(minutes: number): string {
  const hours = minutes / 60
  return hours === 1 ? 'every hour' : `every ${hours} hours`
}

// Reporting compliance (DECISIONS 106), Coloplus staff only: whether each site
// was checked on when it should have been. Updates are expected once per slot of
// the longest acceptable gap from local midnight; a slot the site was down for
// throughout is not expected. Compliance is actual over expected, from the
// counts, never an average of percentages.
export function ReportingCompliance() {
  const [range, setRange] = useState<Range>('week')
  const today = watToday()
  const from = range === 'today' ? today : shiftDate(today, range === 'week' ? -6 : -29)
  const query = useCompliance({ from, to: today })
  const report = query.data
  const totals = report?.totals
  const sites = report?.sites ?? NO_SITES
  const nowMs = useNow()

  const columns = useMemo<Column<SiteCompliance>[]>(
    () => [
      {
        header: 'Site',
        accessor: (s) => s.siteName,
        cell: (s) => (
          <div className="min-w-40">
            <Link
              to={`${registrySitePath(s.siteId)}?tab=checkins`}
              className="font-medium text-text hover:text-primary-700 hover:underline"
            >
              {s.siteName}
            </Link>
            <p className="mt-0.5 text-xs text-text-muted">
              {s.tenantId} · {s.state}
            </p>
          </div>
        ),
      },
      {
        header: 'Compliance',
        accessor: (s) => s.totals.compliancePercent ?? -1,
        sortable: true,
        align: 'right',
        cell: (s) => (
          <span className="text-sm font-semibold text-text">
            {formatPercent(s.totals.compliancePercent)}
          </span>
        ),
      },
      {
        header: 'Expected',
        accessor: (s) => s.totals.expectedUpdates,
        align: 'right',
        cell: (s) => (
          <div className="text-sm text-text">
            {s.totals.expectedUpdates}
            {s.totals.downSlots > 0 && (
              <p className="text-xs text-text-muted">+{s.totals.downSlots} while down</p>
            )}
          </div>
        ),
      },
      {
        header: 'On time',
        accessor: (s) => s.totals.actualUpdates,
        align: 'right',
        cell: (s) => <span className="text-sm text-text">{s.totals.actualUpdates}</span>,
      },
      {
        header: 'Late',
        accessor: (s) => s.totals.lateUpdates,
        align: 'right',
        cell: (s) => <span className="text-sm text-text">{s.totals.lateUpdates}</span>,
      },
      {
        header: 'Missed',
        accessor: (s) => s.totals.missedUpdates,
        align: 'right',
        cell: (s) => (
          <span
            className={`text-sm ${s.totals.missedUpdates > 0 ? 'font-semibold text-warning-700' : 'text-text'}`}
          >
            {s.totals.missedUpdates}
          </span>
        ),
      },
      {
        header: 'Verified time',
        accessor: (s) => s.totals.verifiedPercent ?? -1,
        align: 'right',
        cell: (s) => (
          <span className="text-sm text-text">{formatPercent(s.totals.verifiedPercent)}</span>
        ),
      },
      {
        header: 'Checked in to',
        accessor: (s) => s.trackedUntil ?? '',
        cell: (s) => (
          <span className="text-sm text-text-muted">
            {s.trackedUntil ? clockOrDateWAT(s.trackedUntil, nowMs) : 'Never'}
          </span>
        ),
      },
    ],
    [nowMs]
  )

  return (
    <div className="flex flex-col gap-6">
      <DashboardPageHeader
        eyebrow="Coloplus only"
        title="Reporting compliance"
        subtitle={
          report
            ? `Whether each site was checked on when it should have been: an update is expected ${hoursWord(report.gapMinutes)}, from midnight. The customer never sees this.`
            : 'Whether each site was checked on when it should have been. The customer never sees this.'
        }
      />

      <ChoiceGroup aria-label="Period" options={RANGES} value={range} onChange={setRange} />

      {query.isLoading ? (
        <SkeletonStatCards count={4} />
      ) : query.isError || !totals ? (
        <AlertBanner
          tone="warning"
          title="Could not load reporting compliance."
          description={
            query.error instanceof AuthApiError ? query.error.message : 'Try again in a moment.'
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="Compliance"
            icon={CheckBadgeIcon}
            value={formatPercent(totals.compliancePercent)}
            caption={`${totals.actualUpdates} of ${totals.expectedUpdates} updates on time`}
          />
          <StatCard
            label="Late"
            icon={ClockIcon}
            value={totals.lateUpdates}
            caption="Filled in the same day, after the fact"
          />
          <StatCard
            label="Missed"
            icon={ExclamationTriangleIcon}
            value={totals.missedUpdates}
            caption="Filled in on a later day, or never"
          />
          <StatCard
            label="Verified time"
            icon={ShieldCheckIcon}
            value={formatPercent(totals.verifiedPercent)}
            caption={`${totals.downSlots} slots not expected: the site was down throughout`}
          />
        </div>
      )}

      <DataTable
        data={sites}
        columns={columns}
        getRowId={(s) => s.siteId}
        loading={query.isLoading}
        pageSize={25}
        searchPlaceholder="Search site name..."
        emptyMessage="No sites on the registry in this period."
      />
    </div>
  )
}
