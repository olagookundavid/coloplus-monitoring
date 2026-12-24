import { useMemo, useState, type ReactNode } from 'react'
import { CheckCircleIcon, PlusIcon, ScaleIcon } from '@heroicons/react/24/outline'
import { Link } from 'react-router-dom'

import { ROUTES, ticketDetailPath } from '../../constants'
import {
  useMaintenanceWindows,
  usePermissions,
  useSiteProfile,
  useTickets,
  useTransitionAcceptanceMutation,
} from '../../hooks'
import type { SiteOverview } from '../../services'
import { POWER_SOURCE_LABELS, type Dispute, type MaintenanceWindow, type Ticket } from '../../types'
import {
  acceptanceStageLabel,
  disputeStatusLabel,
  formatDateTimeWAT,
  formatMinutes,
  maintenanceStatusLabel,
  siteStatusLabel,
  ticketStatusLabel,
  toast,
} from '../../utils'
import { SkeletonListItems } from '../skeletons'
import {
  Button,
  ConfirmDialog,
  ConfirmSummary,
  DataTable,
  StatusBadge,
  Textarea,
  type Column,
} from '../ui'

const NO_DISPUTES: Dispute[] = []
const NO_TICKETS: Ticket[] = []
const NO_WINDOWS: MaintenanceWindow[] = []

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="text-sm font-medium break-words text-text sm:text-right">{value || '—'}</dd>
    </div>
  )
}

function Card({
  title,
  children,
  action,
}: {
  title: string
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <section className="rounded-lg border border-border bg-surface p-4 sm:p-5" aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-text">{title}</h3>
        {action}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  )
}

export interface SiteSectionProps {
  siteId: string
  overview: SiteOverview | undefined
  loading: boolean
}

function minutesToTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h4 className="text-sm font-semibold text-text">{title}</h4>
      <dl className="divide-y divide-border">{children}</dl>
    </section>
  )
}

// The site's own record: where it is, what it runs on and who looks after it.
// Coloplus staff get the whole master record (GET /sites/:id); the customer
// gets the profile the site overview gives them.
export function SiteAboutSection({ siteId, overview, loading }: SiteSectionProps) {
  const { can } = usePermissions()
  const staff = !can('published.read')
  const recordQuery = useSiteProfile(siteId, staff)
  const record = recordQuery.data
  const site = overview?.site

  if (staff && record) {
    const status = siteStatusLabel(record.status)
    const contact =
      [record.accessContactName, record.accessContactPhone].filter(Boolean).join(' · ') || ''
    return (
      <Card title="About this site">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Group title="Identity">
            <Row label="Tenant ID" value={record.tenantId} />
            <Row label="Site ID" value={record.siteCode} />
            <Row label="Type" value={record.siteType} />
            <Row label="Status" value={status.label} />
            <Row label="Commissioning date" value={record.commissioningDate ?? ''} />
          </Group>
          <Group title="Location">
            <Row label="Address" value={record.address} />
            <Row label="Region" value={record.region} />
            <Row label="State" value={record.state} />
            <Row
              label="Coordinates"
              value={
                record.latitude != null && record.longitude != null
                  ? `${record.latitude}, ${record.longitude}`
                  : ''
              }
            />
          </Group>
          <Group title="Power and fuel">
            <Row
              label="Power sources"
              value={record.powerSources.map((p) => POWER_SOURCE_LABELS[p]).join(', ')}
            />
            <Row label="Generator capacity" value={record.generatorCapacity} />
            <Row
              label="Litres per running hour"
              value={record.consumptionLPH != null ? String(record.consumptionLPH) : ''}
            />
            <Row
              label="Tank capacity (litres)"
              value={record.tankCapacityLitres != null ? String(record.tankCapacityLitres) : ''}
            />
          </Group>
          <Group title="Contacts and team">
            <Row label="Responsible team" value={record.responsibleTeam} />
            <Row label="Operations supervisor" value={record.supervisorName} />
            <Row label="Access contact" value={contact} />
          </Group>
          <Group title="Reporting rules">
            <Row
              label="Service window"
              value={
                record.serviceStartMinute === 0 && record.serviceEndMinute === 1440
                  ? 'Open all day'
                  : `${minutesToTime(record.serviceStartMinute)} to ${minutesToTime(record.serviceEndMinute)}`
              }
            />
            <Row label="Freshness (hours)" value={String(record.freshnessHours)} />
            <Row
              label="Unreported time reads as"
              value={record.unreportedTime === 'unknown' ? 'Unknown' : 'Available'}
            />
          </Group>
          <Group title="Record">
            <Row label="Created" value={formatDateTimeWAT(record.createdAt)} />
            <Row label="Last updated" value={formatDateTimeWAT(record.updatedAt)} />
          </Group>
        </div>
      </Card>
    )
  }

  return (
    <Card title="About this site">
      {loading || (staff && recordQuery.isLoading) ? (
        <ul className="flex flex-col gap-2">
          <SkeletonListItems count={3} withBadge={false} />
        </ul>
      ) : !site ? (
        <p className="text-sm text-text-muted">The site's details could not be loaded.</p>
      ) : (
        <dl className="divide-y divide-border">
          <Row label="Tenant ID" value={site.tenantId} />
          <Row label="Site ID" value={site.siteCode} />
          <Row label="Type" value={site.siteType} />
          <Row label="Address" value={site.address} />
          <Row label="Region" value={site.region} />
          <Row label="State" value={site.state} />
          <Row label="Power sources" value={site.powerSources.join(', ')} />
          <Row label="Generator capacity" value={site.generatorCapacity} />
          <Row label="Commissioning date" value={site.commissioningDate ?? ''} />
        </dl>
      )}
    </Card>
  )
}

export interface SiteRequestsSectionProps extends SiteSectionProps {
  siteName: string
  onRaiseDispute?: () => void
  onCreateTicket?: () => void
}

// Disputes and questions about this site. A customer opens their own; Coloplus
// staff answer them from Customer requests.
export function SiteRequestsSection({
  siteId,
  overview,
  loading,
  onRaiseDispute,
  onCreateTicket,
}: SiteRequestsSectionProps) {
  const { can } = usePermissions()
  const customer = can('published.read')
  const canReadTickets = can(['tickets.read', 'tickets.raise', 'tickets.manage'])
  const ticketsQuery = useTickets({ siteId }, { enabled: canReadTickets })
  const disputes = overview?.disputes ?? NO_DISPUTES
  const tickets = ticketsQuery.data ?? NO_TICKETS

  const disputeColumns = useMemo<Column<Dispute>[]>(
    () => [
      {
        header: 'Dispute',
        accessor: (d) => d.ref,
        cell: (d) =>
          customer ? (
            <Link
              to={`${ROUTES.CUSTOMER_DISPUTES}?dispute=${d.id}`}
              className="text-sm font-medium text-primary-700 hover:underline"
            >
              {d.ref} · {d.title}
            </Link>
          ) : (
            <span className="text-sm font-medium text-text">
              {d.ref} · {d.title}
            </span>
          ),
      },
      {
        header: 'Status',
        accessor: (d) => d.status,
        cell: (d) => {
          const { label, tone } = disputeStatusLabel(d.status)
          return <StatusBadge label={label} tone={tone} />
        },
      },
    ],
    [customer]
  )
  const ticketColumns = useMemo<Column<Ticket>[]>(
    () => [
      {
        header: 'Question',
        accessor: (t) => t.ref,
        cell: (t) =>
          customer ? (
            <Link
              to={ticketDetailPath(t.id)}
              className="text-sm font-medium text-primary-700 hover:underline"
            >
              {t.ref} · {t.subject}
            </Link>
          ) : (
            <span className="text-sm font-medium text-text">
              {t.ref} · {t.subject}
            </span>
          ),
      },
      {
        header: 'Status',
        accessor: (t) => t.status,
        cell: (t) => {
          const { label, tone } = ticketStatusLabel(t.status)
          return <StatusBadge label={label} tone={tone} />
        },
      },
    ],
    [customer]
  )

  return (
    <div className="flex flex-col gap-4">
      {!customer && (
        <p className="text-sm text-text-muted">
          Disputes and questions are answered from{' '}
          <Link
            to={ROUTES.OPS_CUSTOMER_REQUESTS}
            className="font-medium text-primary-700 underline"
          >
            Customer requests
          </Link>
          .
        </p>
      )}
      <Card
        title="Disputes about this site"
        action={
          onRaiseDispute && (
            <Button
              variant="outline"
              size="sm"
              icon={ScaleIcon}
              className="min-h-11"
              onClick={onRaiseDispute}
            >
              Raise a dispute
            </Button>
          )
        }
      >
        <DataTable
          data={disputes}
          columns={disputeColumns}
          getRowId={(d) => d.id}
          loading={loading}
          searchable={false}
          compact
          pageSize={10}
          emptyMessage="No disputes about this site."
        />
      </Card>
      {canReadTickets && (
        <Card
          title="Questions about this site"
          action={
            onCreateTicket && (
              <Button
                variant="outline"
                size="sm"
                icon={PlusIcon}
                className="min-h-11"
                onClick={onCreateTicket}
              >
                Ask a question
              </Button>
            )
          }
        >
          <DataTable
            data={tickets}
            columns={ticketColumns}
            getRowId={(t) => t.id}
            loading={ticketsQuery.isLoading}
            searchable={false}
            compact
            pageSize={10}
            emptyMessage="No questions about this site."
          />
        </Card>
      )}
    </div>
  )
}

export interface SiteMaintenanceSectionProps {
  siteId: string
  onPlan?: () => void
}

// Planned maintenance for this site: requested, approved, rejected, cancelled.
// Approved time is left out of the eligible time in every figure.
export function SiteMaintenanceSection({ siteId, onPlan }: SiteMaintenanceSectionProps) {
  const query = useMaintenanceWindows({ siteId })
  const windows = query.data?.windows ?? NO_WINDOWS
  const columns = useMemo<Column<MaintenanceWindow>[]>(
    () => [
      {
        header: 'When',
        accessor: (w) => w.startsAt,
        cell: (w) => (
          <div className="min-w-44">
            <p className="text-sm font-medium text-text">
              {formatDateTimeWAT(w.startsAt)} to {formatDateTimeWAT(w.endsAt)}
            </p>
            <p className="mt-0.5 text-xs text-text-muted">{formatMinutes(w.minutes)}</p>
          </div>
        ),
      },
      {
        header: 'Reason',
        accessor: (w) => w.reason,
        cell: (w) => <span className="text-sm text-text">{w.reason}</span>,
      },
      {
        header: 'Status',
        accessor: (w) => w.status,
        cell: (w) => {
          const { label, tone } = maintenanceStatusLabel(w.status)
          return <StatusBadge label={label} tone={tone} />
        },
      },
    ],
    []
  )
  return (
    <Card
      title="Planned maintenance"
      action={
        onPlan && (
          <Button variant="outline" size="sm" icon={PlusIcon} className="min-h-11" onClick={onPlan}>
            Plan maintenance
          </Button>
        )
      }
    >
      <p className="mb-3 text-sm text-text-muted">
        Approved maintenance is left out of the site's eligible time, so it does not count as
        downtime.
      </p>
      <DataTable
        data={windows}
        columns={columns}
        getRowId={(w) => w.id}
        loading={query.isLoading}
        searchable={false}
        compact
        pageSize={10}
        emptyMessage="No planned maintenance for this site."
      />
    </Card>
  )
}

type PendingAcceptance = { stage: 'inspected' | 'accepted' | 'rejected'; reason?: string }

export interface SiteAcceptanceSectionProps extends SiteSectionProps {
  siteName: string
}

// Commissioning and acceptance. Only the customer's own decision is
// acceptance, and acceptance is what brings a site into service (DECISIONS 036).
export function SiteAcceptanceSection({
  siteId,
  siteName,
  overview,
  loading,
}: SiteAcceptanceSectionProps) {
  const { can } = usePermissions()
  const [rejectReason, setRejectReason] = useState('')
  const [pending, setPending] = useState<PendingAcceptance | null>(null)
  const transition = useTransitionAcceptanceMutation()
  const acceptance = overview?.acceptance
  const canAct = can('acceptance.review') && acceptance?.waitingOn === 'customer'

  async function confirm() {
    if (!pending) return
    try {
      await transition.mutateAsync({
        siteId,
        input: { stage: pending.stage, note: pending.reason },
      })
      toast.success(
        pending.stage === 'accepted'
          ? 'Site accepted.'
          : pending.stage === 'rejected'
            ? 'Site rejected.'
            : 'Marked as inspected.'
      )
      setRejectReason('')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update this acceptance record.')
    } finally {
      setPending(null)
    }
  }

  return (
    <Card title="Commissioning and acceptance">
      {loading ? (
        <ul className="flex flex-col gap-2">
          <SkeletonListItems count={2} withBadge={false} />
        </ul>
      ) : !acceptance ? (
        <p className="text-sm text-text-muted">This site has no acceptance process on record.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge
              label={acceptanceStageLabel(acceptance.stage).label}
              tone={acceptanceStageLabel(acceptance.stage).tone}
            />
            {acceptance.overdue && <StatusBadge label="Overdue" tone="danger" />}
          </div>
          <dl className="mt-3 divide-y divide-border">
            <Row
              label="Waiting on"
              value={acceptance.waitingOn === 'customer' ? 'Customer' : 'Coloplus'}
            />
            {acceptance.nextAction && <Row label="Next action" value={acceptance.nextAction} />}
            {acceptance.dueAt && (
              <Row
                label="Due"
                value={`${formatDateTimeWAT(acceptance.dueAt)}${acceptance.overdue ? ' (overdue)' : ''}`}
              />
            )}
            {acceptance.dossier && <Row label="Dossier" value={acceptance.dossier} />}
          </dl>
          {canAct && acceptance.stage === 'ready_for_inspection' && (
            <Button
              className="mt-4"
              icon={CheckCircleIcon}
              onClick={() => setPending({ stage: 'inspected' })}
            >
              Mark inspected
            </Button>
          )}
          {canAct && acceptance.stage === 'inspected' && (
            <div className="mt-4 flex max-w-md flex-col gap-3">
              <Button onClick={() => setPending({ stage: 'accepted' })}>Accept the site</Button>
              <Textarea
                value={rejectReason}
                onChange={(event) => setRejectReason(event.target.value)}
                placeholder="Reason for rejecting (required)"
                aria-label="Reason for rejecting"
              />
              <Button
                variant="outline"
                disabled={!rejectReason.trim()}
                onClick={() => setPending({ stage: 'rejected', reason: rejectReason.trim() })}
              >
                Reject the site
              </Button>
            </div>
          )}
        </>
      )}
      <ConfirmDialog
        open={Boolean(pending)}
        title={
          pending?.stage === 'accepted'
            ? 'Accept this site?'
            : pending?.stage === 'rejected'
              ? 'Reject this site?'
              : 'Mark this site inspected?'
        }
        description={
          pending?.stage === 'accepted'
            ? 'This brings the site into service. Nothing else counts as acceptance.'
            : pending?.stage === 'rejected'
              ? 'Sends the site back to Coloplus to rebuild, with your reason.'
              : 'Confirms the inspection took place. The next step is to accept or reject.'
        }
        body={<ConfirmSummary title={siteName} />}
        tone={pending?.stage === 'rejected' ? 'warning' : 'success'}
        icon={CheckCircleIcon}
        confirmLabel="Confirm"
        pending={transition.isPending}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
    </Card>
  )
}
