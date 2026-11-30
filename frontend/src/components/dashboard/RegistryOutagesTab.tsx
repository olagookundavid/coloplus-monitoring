import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'

import { ROUTES } from '../../constants'
import { useDisputes, usePermissions, useRegistryOutages, useTickets } from '../../hooks'
import type {
  Dispute,
  IncidentWorkflowStatus,
  RegistryBoardSite,
  RegistryOutage,
  Ticket,
} from '../../types'
import {
  componentLabel,
  describeIncidentStatus,
  formatDateTimeWAT,
  formatMinutesWords,
  shiftDate,
  watToday,
} from '../../utils'
import { AlertBanner, DataTable, Field, Input, Select, StatusBadge, type Column } from '../ui'
import { OutageRequestActions, type RequestHandler } from './RequestActions'

export interface RegistryOutagesTabProps {
  sites: RegistryBoardSite[]
  /** A customer chooses to dispute or ask about an outage. */
  onRequest?: RequestHandler
}

const NO_OUTAGES: RegistryOutage[] = []
const NO_DISPUTES: Dispute[] = []
const NO_TICKETS: Ticket[] = []

// The backend filters on whether the outage is restored; the incident's own
// workflow status (reported, assigned, verified and so on) is shown on the row
// for staff.
const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'Open and restored' },
  { value: 'open', label: 'Still down' },
  { value: 'restored', label: 'Restored' },
]

const WORKFLOW_STATUSES = new Set<string>([
  'reported',
  'acknowledged',
  'assigned',
  'in_progress',
  'restored',
  'verified',
  'closed',
])

// Every outage the registry has opened as an incident, browsable by day or
// period. The same list is what a customer sees, limited server-side to the
// fields that are safe for them, so this renders only what arrives.
export function RegistryOutagesTab({ sites, onRequest }: RegistryOutagesTabProps) {
  const permissions = usePermissions()
  const canDispute = permissions.can('disputes.raise')
  const canAsk = permissions.can('tickets.raise')
  const customerRequests = Boolean(onRequest) && (canDispute || canAsk)
  const disputesQuery = useDisputes({ openOnly: true }, { enabled: customerRequests })
  const ticketsQuery = useTickets({}, { enabled: customerRequests })
  // Staff can open the incident pages; a customer cannot open an incident that
  // has not been published to them, so the reference is plain text for them.
  const incidentsRoute = permissions.can('incidents.manage')
    ? ROUTES.OPS_SUPERVISOR_INCIDENTS
    : permissions.can('incidents.create')
      ? ROUTES.OPS_INCIDENTS
      : null
  const today = watToday()
  const [from, setFrom] = useState(() => shiftDate(today, -6))
  const [to, setTo] = useState(today)
  const [siteId, setSiteId] = useState('')
  const [status, setStatus] = useState('')

  const rangeOk = from !== '' && to !== '' && from <= to
  const query = useRegistryOutages({ from, to, siteId, status }, rangeOk)
  const rows = query.data?.outages ?? NO_OUTAGES

  const columns = useMemo<Column<RegistryOutage>[]>(
    () => [
      {
        header: 'Site',
        accessor: (outage) => outage.siteName ?? outage.label,
        cell: (outage) => (
          <div className="min-w-40">
            <p className="font-medium text-text">{outage.siteName ?? 'Site'}</p>
            <p className="mt-0.5 text-xs text-text-muted">
              {incidentsRoute ? (
                <Link to={incidentsRoute} className="text-primary-700 underline">
                  {outage.label}
                </Link>
              ) : (
                outage.label
              )}
            </p>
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
        accessor: (outage) => outage.reason?.label ?? outage.category ?? '',
        cell: (outage) => {
          if (outage.reason) {
            // The component, then the fault the response carries (everyone who
            // holds registry.detail gets it); a bare component when it has none.
            const component = componentLabel(outage.reason.component)
            const fault = outage.reason.label
            return fault && fault.toLowerCase() !== component.toLowerCase()
              ? `${component}: ${fault}`
              : component
          }
          return outage.category
            ? outage.category.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
            : '—'
        },
      },
      {
        header: 'Status',
        accessor: (outage) => outage.status,
        cell: (outage) => {
          if (!WORKFLOW_STATUSES.has(outage.status)) {
            // A customer's row: open or restored.
            return outage.status === 'restored' ? (
              <StatusBadge label="Restored" tone="success" />
            ) : (
              <StatusBadge label="Still down" tone="danger" />
            )
          }
          const { label, tone } = describeIncidentStatus(outage.status as IncidentWorkflowStatus)
          return <StatusBadge label={label} tone={tone} />
        },
      },
      ...(customerRequests && onRequest
        ? [
            {
              header: 'Your requests',
              accessor: () => '',
              cell: (outage: RegistryOutage) => (
                <OutageRequestActions
                  outage={outage}
                  siteName={outage.siteName ?? 'Site'}
                  disputes={disputesQuery.data ?? NO_DISPUTES}
                  tickets={ticketsQuery.data ?? NO_TICKETS}
                  canDispute={canDispute}
                  canAsk={canAsk}
                  onRequest={onRequest}
                />
              ),
            },
          ]
        : []),
    ],
    [
      incidentsRoute,
      customerRequests,
      onRequest,
      disputesQuery.data,
      ticketsQuery.data,
      canDispute,
      canAsk,
    ]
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
        emptyMessage="No outages in this period. Every site stayed up, or nothing has been recorded yet. Pick other dates above to look further back."
      />
    </div>
  )
}
