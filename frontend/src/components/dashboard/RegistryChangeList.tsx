import { useState } from 'react'
import { CheckIcon, NoSymbolIcon, XMarkIcon } from '@heroicons/react/24/outline'

import {
  useApproveRegistryEventMutation,
  usePermissions,
  useRejectRegistryEventMutation,
  useVoidRegistryEventMutation,
} from '../../hooks'
import { AuthApiError } from '../../services'
import type { RegistryEvent } from '../../types'
import {
  componentLabel,
  formatDateTimeWAT,
  formatMinutesWords,
  toast,
  trackSentence,
  voidReasonError,
} from '../../utils'
import { Button, ConfirmDialog, ConfirmSummary, Field, StatusBadge, Textarea } from '../ui'

export interface RegistryChangeListProps {
  siteName: string
  events: RegistryEvent[]
}

type PendingAction =
  | { kind: 'void'; event: RegistryEvent }
  | { kind: 'approve'; event: RegistryEvent }
  | { kind: 'reject'; event: RegistryEvent }

function describeEvent(event: RegistryEvent): string {
  const sentence = trackSentence(event.track, event.value)
  if (event.reason) {
    const where = event.reason.component ? `${componentLabel(event.reason.component)}: ` : ''
    return `${sentence} · ${where}${event.reason.label}`
  }
  return sentence
}

// "entered 40 min later" appears only when the entry was made well after the
// time it describes, so a late entry is never mistaken for a live one.
function lateness(event: RegistryEvent): string | null {
  const gap = (new Date(event.enteredAt).getTime() - new Date(event.occurredAt).getTime()) / 60_000
  return gap >= 5 ? `entered ${formatMinutesWords(gap)} later` : null
}

// Every change, newest first: when it happened, what changed, why, who entered
// it and when. Nothing is ever edited or deleted; a mistaken entry is voided
// with a reason and stays in the list struck through. Entries more than six
// hours late wait here for a supervisor.
export function RegistryChangeList({ siteName, events }: RegistryChangeListProps) {
  const permissions = usePermissions()
  const canApprove = permissions.can('registry.approve')
  const canVoid = permissions.can('registry.record') || canApprove

  const voidMutation = useVoidRegistryEventMutation()
  const approveMutation = useApproveRegistryEventMutation()
  const rejectMutation = useRejectRegistryEventMutation()

  const [action, setAction] = useState<PendingAction | null>(null)
  const [reason, setReason] = useState('')

  const ordered = [...events].sort(
    (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()
  )

  function close() {
    setAction(null)
    setReason('')
  }

  async function confirm() {
    if (!action) return
    try {
      if (action.kind === 'void') {
        await voidMutation.mutateAsync({ id: action.event.id, reason: reason.trim() })
        toast.success('Entry voided. It stays in the list.')
      } else if (action.kind === 'approve') {
        const approved = await approveMutation.mutateAsync(action.event.id)
        toast.success(
          approved.incident?.label
            ? `Entry approved. It counts now, and incident ${approved.incident.label} is updated.`
            : 'Entry approved. It counts now.'
        )
      } else {
        await rejectMutation.mutateAsync({ id: action.event.id, reason: reason.trim() })
        toast.success('Entry rejected.')
      }
      close()
    } catch (error) {
      toast.error(error instanceof AuthApiError ? error.message : 'Could not complete that.')
    }
  }

  const needsReason = action?.kind === 'void' || action?.kind === 'reject'
  const reasonError = needsReason ? voidReasonError(reason) : undefined
  const pending = voidMutation.isPending || approveMutation.isPending || rejectMutation.isPending

  if (ordered.length === 0) {
    return (
      <p className="rounded-lg border border-border p-4 text-sm text-text-muted">
        Nobody has recorded a change for this period. The site stays as it was.
      </p>
    )
  }

  return (
    <>
      <ul className="flex flex-col gap-2">
        {ordered.map((event) => {
          const voided = event.state === 'voided'
          const later = lateness(event)
          return (
            <li key={event.id} className="rounded-lg border border-border bg-surface p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className={`text-sm font-medium text-text ${voided ? 'line-through' : ''}`}>
                    {formatDateTimeWAT(event.occurredAt)} · {describeEvent(event)}
                  </p>
                  {event.note && (
                    <p className={`mt-0.5 text-sm text-text-muted ${voided ? 'line-through' : ''}`}>
                      {event.note}
                    </p>
                  )}
                  <p className="mt-0.5 text-xs text-text-muted">
                    Entered by {event.enteredByName ?? 'a team member'} at{' '}
                    {formatDateTimeWAT(event.enteredAt)}
                    {later ? ` (${later})` : ''}
                  </p>
                  {event.state === 'voided' && (
                    <p className="mt-0.5 text-xs text-text-muted">
                      Voided{event.decidedByName ? ` by ${event.decidedByName}` : ''}
                      {event.voidReason ? `: ${event.voidReason}` : ''}
                    </p>
                  )}
                  {event.state === 'rejected' && (
                    <p className="mt-0.5 text-xs text-text-muted">
                      Rejected{event.decidedByName ? ` by ${event.decidedByName}` : ''}
                      {event.voidReason ? `: ${event.voidReason}` : ''}
                    </p>
                  )}
                  {event.state === 'active' && event.decidedByName && (
                    <p className="mt-0.5 text-xs text-text-muted">
                      Approved by {event.decidedByName}
                    </p>
                  )}
                </div>
                {event.state === 'pending_approval' && (
                  <StatusBadge label="Awaiting supervisor approval" tone="warning" />
                )}
              </div>

              {event.state === 'pending_approval' && canApprove && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    variant="success"
                    icon={CheckIcon}
                    onClick={() => setAction({ kind: 'approve', event })}
                  >
                    Approve
                  </Button>
                  <Button
                    variant="outline"
                    icon={XMarkIcon}
                    onClick={() => setAction({ kind: 'reject', event })}
                  >
                    Reject
                  </Button>
                </div>
              )}
              {(event.state === 'active' || event.state === 'pending_approval') && canVoid && (
                <div className="mt-2">
                  <Button
                    variant="ghost"
                    icon={NoSymbolIcon}
                    onClick={() => setAction({ kind: 'void', event })}
                  >
                    Void this entry
                  </Button>
                </div>
              )}
            </li>
          )
        })}
      </ul>

      <ConfirmDialog
        open={action !== null}
        title={
          action?.kind === 'approve'
            ? 'Approve this late entry?'
            : action?.kind === 'reject'
              ? 'Reject this late entry?'
              : 'Void this entry?'
        }
        tone={
          action?.kind === 'approve' ? 'success' : action?.kind === 'reject' ? 'warning' : 'danger'
        }
        icon={action?.kind === 'approve' ? CheckIcon : NoSymbolIcon}
        confirmLabel={
          action?.kind === 'approve'
            ? 'Approve'
            : action?.kind === 'reject'
              ? 'Reject'
              : 'Void entry'
        }
        pending={pending}
        confirmDisabled={needsReason && reasonError !== undefined}
        body={
          action && (
            <div className="flex flex-col gap-3">
              <ConfirmSummary
                title={siteName}
                meta={`${formatDateTimeWAT(action.event.occurredAt)} WAT`}
                rows={[{ label: 'Change', value: describeEvent(action.event) }]}
              />
              {needsReason && (
                <Field label="Reason" htmlFor="registry-decision-reason" hint={reasonError}>
                  <Textarea
                    id="registry-decision-reason"
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </Field>
              )}
              {action.kind === 'void' && (
                <p className="text-sm text-text-muted">
                  Nothing is deleted. The entry stays in the list, struck through, with your reason.
                </p>
              )}
            </div>
          )
        }
        onConfirm={() => void confirm()}
        onCancel={close}
      />
    </>
  )
}
