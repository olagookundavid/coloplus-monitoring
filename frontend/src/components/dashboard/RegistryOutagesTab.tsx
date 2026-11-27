import { useMemo, useState } from 'react'

import { useRegistryOutages } from '../../hooks'
import type { IncidentWorkflowStatus, RegistryBoardSite, RegistryOutage } from '../../types'
import {
  describeIncidentStatus,
  formatDateTimeWAT,
  formatMinutesWords,
  shiftDate,
  watToday,
} from '../../utils'
import { AlertBanner, DataTable, Field, Input, Select, StatusBadge, type Column } from '../ui'

export interface RegistryOutagesTabProps {
  sites: RegistryBoardSite[]
}

const NO_OUTAGES: RegistryOutage[] = []

const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'Every status' },
  { value: 'reported', label: 'Reported' },
  { value: 'acknowledged', label: 'Acknowledged' },
  { value: 'assigned', label: 'Assigned' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'restored', label: 'Restored' },
  { value: 'verified', label: 'Verified' },
  { value: 'closed', label: 'Closed' },
]

// Every outage the registry has opened as an incident, browsable by day or
// period. The same list is what a customer sees, limited server-side to the
// fields that are safe for them, so this renders only what arrives.
export function RegistryOutagesTab({ sites }: RegistryOutagesTabProps) {
  const today = watToday()
  const [from, setFrom] = useState(() => shiftDate(today, -6))
  const [to, setTo] = useState(today)
  const [siteId, setSiteId] = useState('')
  const [status, setStatus] = useState('')

  const rangeOk = from !== '' && to !== '' && from <= to
  const query = useRegistryOutages({ from, to, siteId, status }, rangeOk)
  const rows = query.data ?? NO_OUTAGES

  const columns = useMemo<Column<RegistryOutage>[]>(
    () => [
      {
        header: 'Site',
        accessor: (outage) => outage.siteName ?? outage.label,
        cell: (outage) => (
          <div className="min-w-40">
            <p className="font-medium text-text">{outage.siteName ?? 'Site'}</p>
            <p className="mt-0.5 text-xs text-text-muted">{outage.label}</p>
          </div>
        ),
      },
      {
        header: 'Went down',
        accessor: (outage) => outage.startedAt,
        cell: (outage) => formatDateTimeWAT(outage.startedAt),
      },
      {
        header: 'Restored',
        accessor: (outage) => outage.restoredAt ?? '',
        cell: (outage) => (outage.restoredAt ? formatDateTimeWAT(outage.restoredAt) : 'Still down'),
      },
      {
        header: 'Duration',
        accessor: (outage) => outage.durationMinutes ?? '',
        cell: (outage) =>
          outage.durationMinutes === null ? '—' : formatMinutesWords(outage.durationMinutes),
      },
      {
        header: 'Cause',
        accessor: (outage) => outage.category ?? '',
        cell: (outage) =>
          outage.category
            ? outage.category.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
            : '—',
      },
      {
        header: 'Status',
        accessor: (outage) => outage.status,
        cell: (outage) => {
          const { label, tone } = describeIncidentStatus(outage.status as IncidentWorkflowStatus)
          return <StatusBadge label={label} tone={tone} />
        },
      },
    ],
    []
  )

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="From" htmlFor="outages-from">
          <Input
            id="outages-from"
            type="date"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
          />
        </Field>
        <Field label="To" htmlFor="outages-to">
          <Input
            id="outages-to"
            type="date"
            value={to}
            min={from || undefined}
            max={today}
            onChange={(e) => setTo(e.target.value)}
          />
        </Field>
        <Field label="Site" htmlFor="outages-site">
          <Select id="outages-site" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
            <option value="">Every site</option>
            {sites.map((site) => (
              <option key={site.siteId} value={site.siteId}>
                {site.siteName}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Status" htmlFor="outages-status">
          <Select id="outages-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {!rangeOk && (
        <AlertBanner
          tone="warning"
          title="Choose a start date that is on or before the end date."
        />
      )}
      {query.isError && (
        <AlertBanner
          tone="warning"
          title="Could not load outages."
          description="Try again in a moment."
        />
      )}

      <DataTable
        data={rows}
        columns={columns}
        getRowId={(outage) => outage.id}
        loading={query.isLoading && rangeOk}
        searchPlaceholder="Search site or incident number..."
        emptyMessage="No outages in this period. Every site stayed up, or nothing has been recorded yet."
      />
    </div>
  )
}
