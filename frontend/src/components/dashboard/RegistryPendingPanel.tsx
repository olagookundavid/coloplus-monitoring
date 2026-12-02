import { useMemo, useState, type FormEvent } from 'react'
import { CheckCircleIcon, ClockIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'

import {
  useConfirmRegistryEventMutation,
  useDowntimeReasons,
  useNow,
  usePermissions,
  useRecordRegistryEventMutation,
} from '../../hooks'
import { AuthApiError } from '../../services'
import type { RegistryBoardSite } from '../../types'
import { componentLabel, formatDateTimeWAT, formatElapsed, isOlderThan, toast } from '../../utils'
import {
  AlertBanner,
  Button,
  ConfirmDialog,
  ConfirmSummary,
  Field,
  Input,
  SidePanel,
  Textarea,
} from '../ui'
import { DowntimeCauseFields } from './DowntimeCauseFields'

/** mark: the site shows a sign of an outage that is not confirmed yet.
    confirm: complete a pending confirmation with the real cause. */
export type PendingFlowMode = 'mark' | 'confirm'

export interface RegistryPendingPanelProps {
  mode: PendingFlowMode
  site: RegistryBoardSite
  onClose: () => void
}

// The rule the backend enforces: an entry older than this waits for a supervisor.
const LATE_ENTRY_HOURS = 6

function localDatetimeValue(ms: number): string {
  const offsetMs = new Date(ms).getTimezoneOffset() * 60000
  return new Date(ms - offsetMs).toISOString().slice(0, 16)
}

function newClientKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

type FieldName = 'occurredAt' | 'component' | 'reasonCode' | 'note'

// Pending confirmation (DECISIONS 088): the site is not DOWN yet. Marking it
// opens no incident and sends no alert, and its time counts as UP until it is
// confirmed with the real cause (this panel, mode confirm) or the site is
// marked UP. Mounted fresh for each open (the parent keys it), which is what
// gives each open its own client_key.
export function RegistryPendingPanel({ mode, site, onClose }: RegistryPendingPanelProps) {
  const confirming = mode === 'confirm'
  const permissions = usePermissions()
  const canApprove = permissions.can('registry.approve')
  const nowMs = useNow()

  const reasonsQuery = useDowntimeReasons(confirming)
  const markMutation = useRecordRegistryEventMutation()
  const confirmMutation = useConfirmRegistryEventMutation()
  const pending = confirming ? confirmMutation.isPending : markMutation.isPending

  const [clientKey] = useState(newClientKey)
  const [occurredAt, setOccurredAt] = useState(() => localDatetimeValue(Date.now()))
  const [occurredAtTouched, setOccurredAtTouched] = useState(false)
  const [component, setComponent] = useState('')
  const [reasonCode, setReasonCode] = useState('')
  const [generatorRunning, setGeneratorRunning] = useState<'yes' | 'no'>(
    site.generator === 'running' ? 'yes' : 'no'
  )
  const [note, setNote] = useState('')
  const [touched, setTouched] = useState<Partial<Record<FieldName, boolean>>>({})
  const [submitted, setSubmitted] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)

  const reasons = useMemo(
    () => (reasonsQuery.data ?? []).filter((reason) => reason.active),
    [reasonsQuery.data]
  )
  const chosenReason = reasons.find((reason) => reason.code === reasonCode)

  const occurredIso = occurredAt ? new Date(occurredAt).toISOString() : ''
  const isLate =
    !confirming && occurredIso !== '' && isOlderThan(occurredIso, LATE_ENTRY_HOURS, nowMs)
  const markedAt = site.statusSince

  function validate(now: number): Partial<Record<FieldName, string>> {
    const found: Partial<Record<FieldName, string>> = {}
    if (confirming) {
      if (!component) found.component = 'Choose what failed.'
      if (!reasonCode) found.reasonCode = 'Choose the fault.'
      if (chosenReason?.needsNote && note.trim() === '') {
        found.note = 'Say what happened for this reason.'
      }
    } else if (!occurredAt || Number.isNaN(new Date(occurredAt).getTime())) {
      found.occurredAt = 'Enter the date and time.'
    } else if (new Date(occurredAt).getTime() > now + 60_000) {
      found.occurredAt = 'This cannot be in the future.'
    }
    return found
  }
  const errors = validate(nowMs)

  function showError(field: FieldName): string | undefined {
    return touched[field] || submitted ? errors[field] : undefined
  }
  function blur(field: FieldName) {
    setTouched((current) => ({ ...current, [field]: true }))
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
    setFormError(null)
    if (Object.keys(validate(Date.now())).length > 0) return
    if (confirming && !site.confirmEntryId) {
      setFormError('This pending entry is not available any more. Close this and try again.')
      return
    }
    setConfirmOpen(true)
  }

  async function handleConfirm() {
    try {
      if (confirming) {
        const result = await confirmMutation.mutateAsync({
          entryId: site.confirmEntryId as string,
          reasonCode,
          note: note.trim() || undefined,
          generatorRunning: generatorRunning === 'yes',
          clientKey,
        })
        toast.success(
          result.incident?.label
            ? `${site.siteName} is DOWN. Incident ${result.incident.label} opened and the alert is sent.`
            : `${site.siteName} is DOWN. An incident is opened and the alert is sent.`
        )
      } else {
        const result = await markMutation.mutateAsync({
          siteId: site.siteId,
          track: 'status',
          value: 'pending_confirmation',
          occurredAt: occurredAtTouched ? occurredIso : undefined,
          note: note.trim() || undefined,
          clientKey,
        })
        toast.success(
          result.pending
            ? 'Saved. Waiting for a supervisor to approve it.'
            : `${site.siteName} is pending confirmation. Confirm it as DOWN with the cause, or mark it UP.`
        )
      }
      onClose()
    } catch (error) {
      setConfirmOpen(false)
      if (error instanceof AuthApiError && error.status === 409) {
        // The API says why in plain words (someone confirmed or cleared it first).
        toast.info(`${error.message.replace(/\.?$/, '.')} The board is up to date now.`)
        onClose()
        return
      }
      setFormError(
        error instanceof AuthApiError ? error.message : 'Something went wrong. Try again.'
      )
    }
  }

  const timeText = occurredIso ? formatDateTimeWAT(occurredIso) : ''
  const markedText = markedAt ? formatDateTimeWAT(markedAt) : ''

  const title = confirming ? 'Confirm DOWN' : 'Pending confirmation'
  const subtitle = confirming
    ? 'It becomes DOWN from the time it was first marked. The incident is opened and the alert goes to the site’s recipients.'
    : 'The site is not marked DOWN yet. No incident is opened and no alert is sent. Its time counts as UP until you confirm it with the cause, or mark the site UP.'
  const submitLabel = confirming ? 'Confirm DOWN' : 'Mark pending'

  const summaryRows = confirming
    ? [
        ...(markedAt ? [{ label: 'DOWN from', value: markedText }] : []),
        ...(markedAt ? [{ label: 'Pending for', value: formatElapsed(markedAt, nowMs) }] : []),
        ...(chosenReason
          ? [
              {
                label: 'What failed',
                value: `${componentLabel(chosenReason.component)}: ${chosenReason.label}`,
              },
              {
                label: 'Generator still running',
                value: generatorRunning === 'yes' ? 'Yes' : 'No',
              },
            ]
          : []),
      ]
    : []

  return (
    <>
      <SidePanel
        open
        onClose={onClose}
        eyebrow="Site status"
        title={`${title}: ${site.siteName}`}
        subtitle={subtitle}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="registry-pending-form"
              variant={confirming ? 'danger' : 'primary'}
              icon={confirming ? ExclamationTriangleIcon : ClockIcon}
              loading={pending}
            >
              {submitLabel}
            </Button>
          </>
        }
      >
        <form
          id="registry-pending-form"
          noValidate
          onSubmit={handleSubmit}
          className="flex flex-col gap-4"
        >
          {formError && (
            <div
              role="alert"
              className="rounded-lg border border-danger bg-danger-50 p-3 text-sm text-danger-600"
            >
              {formError}
            </div>
          )}

          {confirming ? (
            <>
              {markedAt && (
                <div className="rounded-lg border border-border bg-surface-subtle p-3 text-sm">
                  <p className="font-medium text-text">First marked pending at {markedText}</p>
                  <p className="text-text-muted">
                    {formatElapsed(markedAt, nowMs)} ago. The DOWN time cannot be changed here: it
                    starts at that moment.
                  </p>
                </div>
              )}
              <DowntimeCauseFields
                reasons={reasons}
                loading={reasonsQuery.isLoading}
                component={component}
                reasonCode={reasonCode}
                generatorRunning={generatorRunning}
                componentError={showError('component')}
                reasonError={showError('reasonCode')}
                onComponent={setComponent}
                onReason={setReasonCode}
                onGeneratorRunning={setGeneratorRunning}
                onBlur={blur}
              />
            </>
          ) : (
            <>
              <Field
                label="When did you first see the sign?"
                htmlFor="pending-time"
                error={showError('occurredAt')}
              >
                <Input
                  id="pending-time"
                  type="datetime-local"
                  value={occurredAt}
                  max={localDatetimeValue(nowMs)}
                  invalid={Boolean(showError('occurredAt'))}
                  onChange={(event) => {
                    setOccurredAt(event.target.value)
                    setOccurredAtTouched(true)
                  }}
                  onBlur={() => blur('occurredAt')}
                />
              </Field>
              {isLate && !canApprove && (
                <AlertBanner
                  tone="info"
                  icon={ExclamationTriangleIcon}
                  title={`More than ${LATE_ENTRY_HOURS} hours ago: a supervisor must approve this entry.`}
                  description="It is saved now and counts once a supervisor approves it."
                />
              )}
            </>
          )}

          <Field
            label={confirming ? 'What happened?' : 'What did you see?'}
            htmlFor="pending-note"
            error={showError('note')}
            hint={
              confirming && !chosenReason?.needsNote
                ? 'Optional. Add anything the next person should know.'
                : confirming
                  ? undefined
                  : 'Optional. For example the alarm or the report that made you suspect an outage.'
            }
          >
            <Textarea
              id="pending-note"
              value={note}
              invalid={Boolean(showError('note'))}
              onChange={(event) => setNote(event.target.value)}
              onBlur={() => blur('note')}
            />
          </Field>
        </form>
      </SidePanel>

      <ConfirmDialog
        open={confirmOpen}
        title={
          confirming
            ? `Confirm ${site.siteName} as DOWN from ${markedText}?`
            : `Mark ${site.siteName} pending confirmation from ${timeText}?`
        }
        tone={confirming ? 'warning' : 'info'}
        icon={confirming ? CheckCircleIcon : ClockIcon}
        confirmLabel={submitLabel}
        pending={pending}
        body={
          <ConfirmSummary
            title={site.siteName}
            meta={`${confirming ? markedText : timeText} WAT`}
            rows={summaryRows}
          />
        }
        onConfirm={() => void handleConfirm()}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  )
}
