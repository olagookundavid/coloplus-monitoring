import { useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRightIcon,
  ArrowUturnLeftIcon,
  CheckCircleIcon,
  ExclamationTriangleIcon,
} from '@heroicons/react/24/outline'

import { ROUTES } from '../../constants'
import {
  useApproveMaintenanceMutation,
  useApproveRegistryEventMutation,
  useMaintenanceWindows,
  useRejectMaintenanceMutation,
  useRejectRegistryEventMutation,
} from '../../hooks'
import { AuthApiError } from '../../services'
import { APPROVAL_KIND_BADGES, type ApprovalItem } from '../../types'
import { formatAge, formatDateTimeWAT, nameOrId, toast } from '../../utils'
import { AlertBanner, Button, ConfirmDialog, ConfirmSummary, StatusBadge, Textarea } from '../ui'

// How a decision ended, so the inbox can refresh and let go of the item.
//   done:   the decision went through.
//   stale:  someone else got there first (409 or 404): refresh, nothing to retry.
//   failed: anything else; the item stays so the person can try again.
export type DecisionOutcome = 'done' | 'stale' | 'failed'

const MIN_REASON = 5

function isStale(error: unknown): boolean {
  return error instanceof AuthApiError && (error.status === 404 || error.status === 409)
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

// Shown in place of the actions for something the person made themselves. The
// row stays visible: hiding it would make the list look like it was missing items.
export function SelfDecisionNotice() {
  return (
    <AlertBanner
      tone="warning"
      icon={ExclamationTriangleIcon}
      title="You made this; another person has to decide it."
      description="The second-person rule applies: the person who made it cannot approve or turn it down."
    />
  )
}

function CardShell({ item, children }: { item: ApprovalItem; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-5 rounded-lg border border-border bg-surface p-5 sm:p-6">
      <div>
        <span className="flex flex-wrap items-center gap-1.5">
          <StatusBadge label={APPROVAL_KIND_BADGES[item.kind]} tone="info" />
          <span className="text-xs text-text-muted">waiting {formatAge(item.at)}</span>
        </span>
        <h2 className="mt-2 break-words text-lg font-bold text-text">{item.title}</h2>
        <p className="break-words text-sm text-text-muted">
          {nameOrId(item.siteName, item.siteId)}
          {item.byName && <> · from {item.byName}</>}
        </p>
      </div>
      {children}
    </div>
  )
}

// "happened 2026-11-27T03:15:22+01:00, entered 2026-11-27T13:15:22+01:00", or,
// for a past outage (DECISIONS 093), "down <time>, up <time>, entered <time>".
function describeLateEntry(detail?: string): {
  happened?: string
  entered?: string
  downAt?: string
  upAt?: string
} {
  const past = detail?.match(/down (\S+), up (\S+), entered (\S+)/)
  if (past) return { downAt: past[1], upAt: past[2], entered: past[3] }
  const match = detail?.match(/happened (\S+), entered (\S+)/)
  return match ? { happened: match[1], entered: match[2] } : {}
}

interface DecisionCardProps {
  item: ApprovalItem
  onDecided: (outcome: DecisionOutcome) => void
}

type ConfirmState = { kind: 'approve' | 'reject' } | null

// A late registry entry: approve it so it counts, or turn it down with a reason.
export function RegistryEntryDecisionCard({ item, onDecided }: DecisionCardProps) {
  const approve = useApproveRegistryEventMutation()
  const reject = useRejectRegistryEventMutation()
  const [reason, setReason] = useState('')
  const [confirm, setConfirm] = useState<ConfirmState>(null)
  const busy = useRef(false)
  const { happened, entered, downAt, upAt } = describeLateEntry(item.detail)
  // A past outage is one decision for its DOWN and its UP.
  const isPast = Boolean(downAt && upAt)
  const enabled = item.canDecide
  const reasonOk = reason.trim().length >= MIN_REASON

  async function run() {
    if (!confirm || busy.current) return
    busy.current = true
    const kind = confirm.kind
    try {
      if (kind === 'approve') await approve.mutateAsync(item.id)
      else await reject.mutateAsync({ id: item.id, reason: reason.trim() })
      toast.success(
        kind === 'approve'
          ? isPast
            ? 'Approved. The past outage now counts.'
            : 'Approved. The entry now counts.'
          : 'Turned down.'
      )
      setConfirm(null)
      onDecided('done')
    } catch (error) {
      setConfirm(null)
      if (isStale(error)) {
        toast.error('Someone else already decided this entry, or it no longer fits the record.')
        onDecided('stale')
      } else {
        toast.error(
          errorText(
            error,
            kind === 'approve' ? 'Could not approve this entry.' : 'Could not turn this entry down.'
          )
        )
        onDecided('failed')
      }
    } finally {
      busy.current = false
    }
  }

  return (
    <CardShell item={item}>
      <dl className="divide-y divide-border rounded-lg border border-border text-sm">
        {downAt && <Fact label="Went down" value={formatDateTimeWAT(downAt)} />}
        {upAt && <Fact label="Came back" value={formatDateTimeWAT(upAt)} />}
        {happened && <Fact label="Happened" value={formatDateTimeWAT(happened)} />}
        {entered && <Fact label="Entered" value={formatDateTimeWAT(entered)} />}
        {!happened && !downAt && item.detail && <Fact label="Details" value={item.detail} />}
      </dl>
      <p className="text-sm text-text-muted">
        {isPast
          ? 'This past outage began longer ago than the backdating window, so it counts for nothing until you approve it. Approving counts both the DOWN and the UP, and opens and restores its incident. No site-down email is sent.'
          : 'This entry is older than the backdating window, so it counts for nothing until you approve it. Approving a DOWN opens its incident and sends the alert.'}
      </p>
      {!enabled ? (
        <SelfDecisionNotice />
      ) : (
        <div className="flex flex-col gap-3 border-t border-border pt-5">
          <div>
            <label htmlFor={`reject-${item.id}`} className="text-sm font-medium text-text">
              Reason
            </label>
            <p className="text-xs text-text-muted">
              At least {MIN_REASON} characters, required to turn it down
            </p>
            <Textarea
              id={`reject-${item.id}`}
              className="mt-1.5"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <Button
              variant="success"
              icon={CheckCircleIcon}
              onClick={() => setConfirm({ kind: 'approve' })}
            >
              Approve
            </Button>
            <Button
              variant="outline"
              icon={ArrowUturnLeftIcon}
              disabled={!reasonOk}
              onClick={() => setConfirm({ kind: 'reject' })}
            >
              Turn down
            </Button>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(confirm)}
        title={
          confirm?.kind === 'approve'
            ? isPast
              ? 'Approve this past outage?'
              : 'Approve this late entry?'
            : isPast
              ? 'Turn this past outage down?'
              : 'Turn this entry down?'
        }
        description={
          confirm?.kind === 'approve'
            ? isPast
              ? 'Both the DOWN and the UP will count in the site record.'
              : 'It will count in the site record from the time it says it happened.'
            : isPast
              ? 'Neither the DOWN nor the UP will ever count. The person who entered it is not told automatically.'
              : 'It will never count. The person who entered it is not told automatically.'
        }
        body={<ConfirmSummary title={item.title} meta={nameOrId(item.siteName, item.siteId)} />}
        confirmLabel={confirm?.kind === 'approve' ? 'Approve' : 'Turn down'}
        tone={confirm?.kind === 'approve' ? 'success' : 'warning'}
        icon={confirm?.kind === 'approve' ? CheckCircleIcon : ArrowUturnLeftIcon}
        pending={approve.isPending || reject.isPending}
        onConfirm={() => void run()}
        onCancel={() => setConfirm(null)}
      />
    </CardShell>
  )
}

// A planned maintenance window: time taken out of the site's eligible time, so a
// second person checks that it is genuine and was asked for in good time.
export function MaintenanceDecisionCard({ item, onDecided }: DecisionCardProps) {
  const approve = useApproveMaintenanceMutation()
  const reject = useRejectMaintenanceMutation()
  const windows = useMaintenanceWindows({ status: 'requested' })
  const window = windows.data?.windows.find((w) => w.id === item.id)
  const [note, setNote] = useState('')
  const [confirm, setConfirm] = useState<ConfirmState>(null)
  const busy = useRef(false)
  const enabled = item.canDecide
  const noteOk = note.trim().length >= MIN_REASON

  async function run() {
    if (!confirm || busy.current) return
    busy.current = true
    const kind = confirm.kind
    try {
      if (kind === 'approve')
        await approve.mutateAsync({ id: item.id, note: note.trim() || undefined })
      else await reject.mutateAsync({ id: item.id, note: note.trim() })
      toast.success(kind === 'approve' ? 'Maintenance approved.' : 'Maintenance turned down.')
      setConfirm(null)
      onDecided('done')
    } catch (error) {
      setConfirm(null)
      if (isStale(error)) {
        toast.error('Someone else already decided this request.')
        onDecided('stale')
      } else {
        toast.error(errorText(error, 'Could not record that decision.'))
        onDecided('failed')
      }
    } finally {
      busy.current = false
    }
  }

  return (
    <CardShell item={item}>
      <dl className="divide-y divide-border rounded-lg border border-border text-sm">
        {window ? (
          <>
            <Fact
              label="When"
              value={`${formatDateTimeWAT(window.startsAt)} to ${formatDateTimeWAT(window.endsAt)}`}
            />
            <Fact label="Length" value={`${window.minutes} minutes`} />
            <Fact label="Why" value={window.reason} />
          </>
        ) : (
          <Fact label="Why" value={item.title.replace(/^Planned maintenance:\s*/, '')} />
        )}
      </dl>
      <p className="text-sm text-text-muted">
        While approved, this time is taken out of the site&apos;s eligible time, so check that it is
        genuine and was asked for in good time.
      </p>
      {!enabled ? (
        <SelfDecisionNotice />
      ) : (
        <div className="flex flex-col gap-3 border-t border-border pt-5">
          <div>
            <label htmlFor={`note-${item.id}`} className="text-sm font-medium text-text">
              Note
            </label>
            <p className="text-xs text-text-muted">
              Optional to approve; at least {MIN_REASON} characters to turn it down
            </p>
            <Textarea
              id={`note-${item.id}`}
              className="mt-1.5"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <Button
              variant="success"
              icon={CheckCircleIcon}
              onClick={() => setConfirm({ kind: 'approve' })}
            >
              Approve
            </Button>
            <Button
              variant="outline"
              icon={ArrowUturnLeftIcon}
              disabled={!noteOk}
              onClick={() => setConfirm({ kind: 'reject' })}
            >
              Turn down
            </Button>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(confirm)}
        title={
          confirm?.kind === 'approve' ? 'Approve this maintenance?' : 'Turn this request down?'
        }
        description={
          confirm?.kind === 'approve'
            ? 'The time is taken out of the site’s eligible time.'
            : 'The request is closed and the time stays in the figures.'
        }
        body={<ConfirmSummary title={item.title} meta={nameOrId(item.siteName, item.siteId)} />}
        confirmLabel={confirm?.kind === 'approve' ? 'Approve' : 'Turn down'}
        tone={confirm?.kind === 'approve' ? 'success' : 'warning'}
        icon={confirm?.kind === 'approve' ? CheckCircleIcon : ArrowUturnLeftIcon}
        pending={approve.isPending || reject.isPending}
        onConfirm={() => void run()}
        onCancel={() => setConfirm(null)}
      />
    </CardShell>
  )
}

// A restoration waiting to be verified. Verifying is done on the outage card on
// the site's registry panel, so this is a link, not a second way of doing it.
export function RestorationDecisionCard({ item }: { item: ApprovalItem }) {
  return (
    <CardShell item={item}>
      <p className="text-sm text-text-muted">
        Someone recorded this site as restored. A different person confirms it with a new
        observation, then the incident can be closed with its root cause.
      </p>
      {!item.canDecide && <SelfDecisionNotice />}
      <div>
        <Link
          to={`${ROUTES.UPTIME_REGISTRY}/${item.siteId}?tab=outage`}
          className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary-700 hover:underline"
        >
          Open the outage
          <ArrowRightIcon className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </CardShell>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 px-4 py-3">
      <dt className="shrink-0 text-text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-right font-medium text-text">{value}</dd>
    </div>
  )
}
