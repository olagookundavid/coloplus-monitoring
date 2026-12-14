import { useMemo, useState, type FormEvent } from 'react'
import { ClockIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'

import {
  useDowntimeReasons,
  useNow,
  usePermissions,
  useRecordPastOutageMutation,
} from '../../hooks'
import { AuthApiError } from '../../services'
import type { RegistryBoardSite } from '../../types'
import {
  componentLabel,
  formatDateTimeWAT,
  formatMinutesWords,
  isOlderThan,
  toast,
} from '../../utils'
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

export interface PastOutagePanelProps {
  site: Pick<RegistryBoardSite, 'siteId' | 'siteName'>
  onClose: () => void
}

// The rule the backend enforces: an outage that began longer ago than this
// waits for a supervisor, who approves both of its entries at once.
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

function parseLocal(value: string): number {
  return value ? new Date(value).getTime() : Number.NaN
}

type FieldName = 'from' | 'to' | 'component' | 'reasonCode' | 'note'

// A past outage (DECISIONS 093): an outage that is already over, entered as one
// DOWN and one UP that the server checks and decides together, so a forgotten
// outage can go in even when a later one is on record. Its incident is opened
// and restored at once and no site-down or site-up email is sent. Mounted fresh
// for each open (the parent keys it), which gives each open its own client_key.
export function PastOutagePanel({ site, onClose }: PastOutagePanelProps) {
  const permissions = usePermissions()
  const canApprove = permissions.can('registry.approve')
  const nowMs = useNow()

  const reasonsQuery = useDowntimeReasons(true)
  const mutation = useRecordPastOutageMutation()

  const [clientKey] = useState(newClientKey)
  const [from, setFrom] = useState(() => localDatetimeValue(Date.now() - 2 * 3600_000))
  const [to, setTo] = useState(() => localDatetimeValue(Date.now() - 3600_000))
  const [component, setComponent] = useState('')
  const [reasonCode, setReasonCode] = useState('')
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

  const fromMs = parseLocal(from)
  const toMs = parseLocal(to)
  const fromIso = Number.isNaN(fromMs) ? '' : new Date(fromMs).toISOString()
  const toIso = Number.isNaN(toMs) ? '' : new Date(toMs).toISOString()
  const timesValid = fromIso !== '' && toIso !== '' && toMs > fromMs
  const isLate = fromIso !== '' && isOlderThan(fromIso, LATE_ENTRY_HOURS, nowMs)
  const downFor = timesValid ? formatMinutesWords((toMs - fromMs) / 60000) : ''

  function validate(now: number): Partial<Record<FieldName, string>> {
    const found: Partial<Record<FieldName, string>> = {}
    if (fromIso === '') found.from = 'Enter when the site went down.'
    else if (fromMs > now) found.from = 'This cannot be in the future.'
    if (toIso === '') found.to = 'Enter when the site came back.'
    else if (toMs > now + 60_000)
      found.to = 'The outage has to be over: this cannot be in the future.'
    else if (fromIso !== '' && toMs <= fromMs)
      found.to = 'This has to be after the time it went down.'
    if (!component) found.component = 'Choose what failed.'
    if (!reasonCode) found.reasonCode = 'Choose the fault.'
    if (chosenReason?.needsNote && note.trim() === '') {
      found.note = 'Say what happened for this reason.'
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
    setConfirmOpen(true)
  }

  async function handleConfirm() {
    try {
      const result = await mutation.mutateAsync({
        siteId: site.siteId,
        from: fromIso,
        to: toIso,
        reasonCode,
        note: note.trim() || undefined,
        clientKey,
      })
      toast.success(
        result.pending
          ? 'Past outage added. It counts once a supervisor approves it.'
          : result.incident?.label
            ? `Past outage added. Incident ${result.incident.label} is opened and restored.`
            : 'Past outage added.'
      )
      onClose()
    } catch (error) {
      setConfirmOpen(false)
      setFormError(
        error instanceof AuthApiError ? error.message : 'Something went wrong. Try again.'
      )
    }
  }

  const fromText = fromIso ? formatDateTimeWAT(fromIso) : ''
  const toText = toIso ? formatDateTimeWAT(toIso) : ''

  return (
    <>
      <SidePanel
        open
        onClose={onClose}
        eyebrow="Site status"
        title={`Add a past outage: ${site.siteName}`}
        subtitle="An outage that is already over: when the site went down, why, and when it came back. Use it for an outage someone forgot to enter."
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="past-outage-form"
              variant="primary"
              icon={ClockIcon}
              loading={mutation.isPending}
            >
              Add past outage
            </Button>
          </>
        }
      >
        <form
          id="past-outage-form"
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

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Went down at" htmlFor="past-outage-from" error={showError('from')}>
              <Input
                id="past-outage-from"
                type="datetime-local"
                value={from}
                max={localDatetimeValue(nowMs)}
                invalid={Boolean(showError('from'))}
                onChange={(event) => setFrom(event.target.value)}
                onBlur={() => blur('from')}
              />
            </Field>
            <Field label="Came back at" htmlFor="past-outage-to" error={showError('to')}>
              <Input
                id="past-outage-to"
                type="datetime-local"
                value={to}
                max={localDatetimeValue(nowMs)}
                invalid={Boolean(showError('to'))}
                onChange={(event) => setTo(event.target.value)}
                onBlur={() => blur('to')}
              />
            </Field>
          </div>

          {downFor && (
            <p className="text-sm text-text-muted">
              Down for <span className="font-medium text-text">{downFor}</span>. The site reads DOWN
              for that time and UP again after it.
            </p>
          )}

          {isLate && !canApprove && (
            <AlertBanner
              tone="info"
              icon={ExclamationTriangleIcon}
              title={`More than ${LATE_ENTRY_HOURS} hours ago: a supervisor must approve this outage.`}
              description="It is saved now and counts once a supervisor approves it. The DOWN and the UP are approved together."
            />
          )}

          <DowntimeCauseFields
            reasons={reasons}
            loading={reasonsQuery.isLoading}
            component={component}
            reasonCode={reasonCode}
            generatorRunning="no"
            componentError={showError('component')}
            reasonError={showError('reasonCode')}
            onComponent={setComponent}
            onReason={setReasonCode}
            onGeneratorRunning={() => undefined}
            onBlur={blur}
            hideGenerator
          />

          <Field
            label="What happened?"
            htmlFor="past-outage-note"
            error={showError('note')}
            hint={
              chosenReason?.needsNote
                ? undefined
                : 'Optional. Add anything the next person should know, such as why it was not entered at the time.'
            }
          >
            <Textarea
              id="past-outage-note"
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
        title={`Add a past outage for ${site.siteName}?`}
        description={
          isLate && !canApprove
            ? 'Both entries wait for a supervisor and count once approved.'
            : 'Its incident is opened and restored at once. No site-down email is sent for an outage that is already over.'
        }
        tone="info"
        icon={ClockIcon}
        confirmLabel="Add past outage"
        pending={mutation.isPending}
        body={
          <ConfirmSummary
            title={site.siteName}
            meta="WAT"
            rows={[
              { label: 'DOWN from', value: fromText },
              { label: 'UP again at', value: toText },
              ...(downFor ? [{ label: 'Down for', value: downFor }] : []),
              ...(chosenReason
                ? [
                    {
                      label: 'What failed',
                      value: `${componentLabel(chosenReason.component)}: ${chosenReason.label}`,
                    },
                  ]
                : []),
            ]}
          />
        }
        onConfirm={() => void handleConfirm()}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  )
}
