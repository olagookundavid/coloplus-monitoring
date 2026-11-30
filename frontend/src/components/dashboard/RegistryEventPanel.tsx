import { useMemo, useState, type FormEvent } from 'react'
import {
  ArrowPathIcon,
  BoltIcon,
  ExclamationTriangleIcon,
  SignalIcon,
} from '@heroicons/react/24/outline'

import {
  useDowntimeReasons,
  useNow,
  usePermissions,
  useRecordRegistryEventMutation,
} from '../../hooks'
import { AuthApiError } from '../../services'
import type { RecordRegistryEventInput, RegistryBoardSite, RegistryTrack } from '../../types'
import {
  componentLabel,
  formatDateTimeWAT,
  formatElapsed,
  isOlderThan,
  toast,
  trackSentence,
} from '../../utils'
import {
  AlertBanner,
  Button,
  ConfirmDialog,
  ConfirmSummary,
  Field,
  Input,
  SegmentedToggle,
  Select,
  SidePanel,
  Textarea,
} from '../ui'

export type RegistryEventKind = 'down' | 'up' | 'generator' | 'grid'

export interface RegistryEventPanelProps {
  kind: RegistryEventKind
  site: RegistryBoardSite
  onClose: () => void
}

// The rule the backend enforces: an entry older than this waits for a
// supervisor, except when a supervisor enters it.
const LATE_ENTRY_HOURS = 6

// datetime-local works in the browser's local wall-clock time, like the other
// time fields in this app (FuelPanel, RequestMaintenanceModal).
function localDatetimeValue(ms: number): string {
  const offsetMs = new Date(ms).getTimezoneOffset() * 60000
  return new Date(ms - offsetMs).toISOString().slice(0, 16)
}

function newClientKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

interface KindCopy {
  eyebrow: string
  title: string
  subtitle: string
  timeLabel: string
  confirmLabel: string
  icon: typeof BoltIcon
}

const KIND_COPY: Record<RegistryEventKind, KindCopy> = {
  down: {
    eyebrow: 'Site status',
    title: 'Mark site DOWN',
    subtitle: 'An incident is opened and the alert goes to the site’s recipients.',
    timeLabel: 'When did it go down?',
    confirmLabel: 'Mark DOWN',
    icon: ExclamationTriangleIcon,
  },
  up: {
    eyebrow: 'Site status',
    title: 'Mark site UP',
    subtitle: 'This records the restoration on the open incident.',
    timeLabel: 'When was power restored?',
    confirmLabel: 'Mark UP',
    icon: SignalIcon,
  },
  generator: {
    eyebrow: 'Generator',
    title: 'Generator on or off',
    subtitle: 'Fuel is used up while the generator runs, whatever the site status.',
    timeLabel: 'When did it change?',
    confirmLabel: 'Record change',
    icon: BoltIcon,
  },
  grid: {
    eyebrow: 'Grid',
    title: 'Grid on or off',
    subtitle: 'Records whether public power is reaching the site.',
    timeLabel: 'When did it change?',
    confirmLabel: 'Record change',
    icon: ArrowPathIcon,
  },
}

const TRACK_FOR_KIND: Record<RegistryEventKind, RegistryTrack> = {
  down: 'status',
  up: 'status',
  generator: 'generator',
  grid: 'grid',
}

function defaultSwitchValue(kind: RegistryEventKind, site: RegistryBoardSite): string {
  if (kind === 'generator') return site.generator === 'running' ? 'stopped' : 'running'
  if (kind === 'grid') return site.grid === 'on' ? 'off' : 'on'
  return kind === 'down' ? 'down' : 'up'
}

type FieldName = 'occurredAt' | 'component' | 'reasonCode' | 'note'

// One form for every status change: Mark DOWN, Mark UP, and the generator and
// grid switches. Mounted fresh for each open (the parent keys it), which is
// what gives each open its own client_key: a double tap or a retried submit of
// the same form never records twice.
export function RegistryEventPanel({ kind, site, onClose }: RegistryEventPanelProps) {
  const copy = KIND_COPY[kind]
  const track = TRACK_FOR_KIND[kind]
  const permissions = usePermissions()
  const canApprove = permissions.can('registry.approve')

  const reasonsQuery = useDowntimeReasons(kind === 'down')
  const mutation = useRecordRegistryEventMutation()

  const [clientKey] = useState(newClientKey)
  const nowMs = useNow()
  const [occurredAt, setOccurredAt] = useState(() => localDatetimeValue(Date.now()))
  const [occurredAtTouched, setOccurredAtTouched] = useState(false)
  const [component, setComponent] = useState('')
  const [reasonCode, setReasonCode] = useState('')
  const [generatorRunning, setGeneratorRunning] = useState<'yes' | 'no'>(
    site.generator === 'running' ? 'yes' : 'no'
  )
  const [switchValue, setSwitchValue] = useState(() => defaultSwitchValue(kind, site))
  const [note, setNote] = useState('')
  const [touched, setTouched] = useState<Partial<Record<FieldName, boolean>>>({})
  const [submitted, setSubmitted] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)

  const reasons = useMemo(
    () => (reasonsQuery.data ?? []).filter((reason) => reason.active),
    [reasonsQuery.data]
  )
  const components = useMemo(
    () => [...new Set(reasons.map((reason) => reason.component))],
    [reasons]
  )
  const faults = useMemo(
    () => reasons.filter((reason) => reason.component === component),
    [reasons, component]
  )
  // Faults of one component are listed under their subgroup (a generator's
  // Mechanical and Electrical faults); a component without subgroups is one list.
  const faultGroups = useMemo(() => {
    const groups = new Map<string, typeof faults>()
    for (const fault of faults) {
      const key = fault.subgroup ?? ''
      groups.set(key, [...(groups.get(key) ?? []), fault])
    }
    return [...groups.entries()]
  }, [faults])
  const chosenReason = reasons.find((reason) => reason.code === reasonCode)

  const occurredIso = occurredAt ? new Date(occurredAt).toISOString() : ''
  const isLate = occurredIso !== '' && isOlderThan(occurredIso, LATE_ENTRY_HOURS, nowMs)

  function validate(now: number): Partial<Record<FieldName, string>> {
    const found: Partial<Record<FieldName, string>> = {}
    if (!occurredAt || Number.isNaN(new Date(occurredAt).getTime())) {
      found.occurredAt = 'Enter the date and time.'
    } else if (new Date(occurredAt).getTime() > now + 60_000) {
      found.occurredAt = 'This cannot be in the future.'
    } else if (
      kind === 'up' &&
      site.statusSince &&
      new Date(occurredAt).getTime() < new Date(site.statusSince).getTime()
    ) {
      found.occurredAt = `This cannot be before the site went down (${formatDateTimeWAT(site.statusSince ?? '')}).`
    }
    if (kind === 'down') {
      if (!component) found.component = 'Choose what failed.'
      if (!reasonCode) found.reasonCode = 'Choose the fault.'
      if (chosenReason?.needsNote && note.trim() === '') {
        found.note = 'Say what happened for this reason.'
      }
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

  const value = kind === 'down' ? 'down' : kind === 'up' ? 'up' : switchValue

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
    setFormError(null)
    if (Object.keys(validate(Date.now())).length > 0) return
    setConfirmOpen(true)
  }

  async function handleConfirm() {
    const input: RecordRegistryEventInput = {
      siteId: site.siteId,
      track,
      value,
      occurredAt: occurredAtTouched ? occurredIso : undefined,
      reasonCode: kind === 'down' ? reasonCode : undefined,
      note: note.trim() || undefined,
      generatorRunning: kind === 'down' ? generatorRunning === 'yes' : undefined,
      clientKey,
    }
    try {
      const result = await mutation.mutateAsync(input)
      if (result.pending) {
        toast.success('Saved. Waiting for a supervisor to approve it.')
      } else if (kind === 'down') {
        toast.success(
          result.incident?.label
            ? `${site.siteName} is DOWN. Incident ${result.incident.label} opened and the alert is sent.`
            : `${site.siteName} is DOWN. An incident is opened and the alert is sent.`
        )
      } else if (kind === 'up') {
        toast.success(`${site.siteName} is UP again.`)
      } else {
        toast.success(`${site.siteName}: ${trackSentence(track, value).toLowerCase()}.`)
      }
      onClose()
    } catch (error) {
      setConfirmOpen(false)
      if (error instanceof AuthApiError && error.status === 409) {
        // The API says why in plain words (already DOWN at that time, a month that
        // is closed). The board refreshes either way.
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
  const confirmTitle =
    kind === 'down'
      ? `Mark ${site.siteName} DOWN from ${timeText}?`
      : kind === 'up'
        ? `Mark ${site.siteName} UP from ${timeText}?`
        : `${trackSentence(track, value)} at ${site.siteName}?`

  const summaryRows = [
    ...(kind === 'down' && chosenReason
      ? [
          {
            label: 'What failed',
            value: `${componentLabel(chosenReason.component)}: ${chosenReason.label}`,
          },
          { label: 'Generator still running', value: generatorRunning === 'yes' ? 'Yes' : 'No' },
        ]
      : []),
    ...(kind === 'up' && occurredIso && site.statusSince
      ? [
          {
            label: 'Down for',
            value: formatElapsed(site.statusSince, new Date(occurredIso).getTime()),
          },
        ]
      : []),
    ...(kind === 'generator' || kind === 'grid'
      ? [{ label: 'New state', value: trackSentence(track, value) }]
      : []),
  ]

  return (
    <>
      <SidePanel
        open
        onClose={onClose}
        eyebrow={copy.eyebrow}
        title={`${copy.title}: ${site.siteName}`}
        subtitle={copy.subtitle}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="registry-event-form"
              variant={kind === 'down' ? 'danger' : kind === 'up' ? 'success' : 'primary'}
              icon={copy.icon}
              loading={mutation.isPending}
            >
              {copy.confirmLabel}
            </Button>
          </>
        }
      >
        <form
          id="registry-event-form"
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

          <Field label={copy.timeLabel} htmlFor="registry-time" error={showError('occurredAt')}>
            <Input
              id="registry-time"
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

          {kind === 'down' && (
            <>
              <Field
                label="What failed?"
                htmlFor="registry-component"
                error={showError('component')}
              >
                <Select
                  id="registry-component"
                  value={component}
                  invalid={Boolean(showError('component'))}
                  disabled={reasonsQuery.isLoading}
                  onChange={(event) => {
                    setComponent(event.target.value)
                    setReasonCode('')
                  }}
                  onBlur={() => blur('component')}
                >
                  <option value="">{reasonsQuery.isLoading ? 'Loading' : 'Choose one'}</option>
                  {components.map((code) => (
                    <option key={code} value={code}>
                      {componentLabel(code)}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field label="Which fault?" htmlFor="registry-fault" error={showError('reasonCode')}>
                <Select
                  id="registry-fault"
                  value={reasonCode}
                  invalid={Boolean(showError('reasonCode'))}
                  disabled={!component}
                  onChange={(event) => setReasonCode(event.target.value)}
                  onBlur={() => blur('reasonCode')}
                >
                  <option value="">{component ? 'Choose one' : 'Choose what failed first'}</option>
                  {faultGroups.map(([group, list]) =>
                    group === '' ? (
                      list.map((reason) => (
                        <option key={reason.code} value={reason.code}>
                          {reason.label}
                        </option>
                      ))
                    ) : (
                      <optgroup key={group} label={group}>
                        {list.map((reason) => (
                          <option key={reason.code} value={reason.code}>
                            {reason.label}
                          </option>
                        ))}
                      </optgroup>
                    )
                  )}
                </Select>
              </Field>

              <Field
                label="Is the generator still running?"
                hint="Fuel keeps being used while it runs, even with the site down."
              >
                <SegmentedToggle
                  aria-label="Is the generator still running?"
                  options={[
                    { value: 'yes', label: 'Yes, running' },
                    { value: 'no', label: 'No, stopped' },
                  ]}
                  value={generatorRunning}
                  onChange={setGeneratorRunning}
                />
              </Field>
            </>
          )}

          {(kind === 'generator' || kind === 'grid') && (
            <Field label="New state">
              <SegmentedToggle
                aria-label={kind === 'generator' ? 'Generator state' : 'Grid state'}
                options={
                  kind === 'generator'
                    ? [
                        { value: 'running', label: 'Running' },
                        { value: 'stopped', label: 'Stopped' },
                      ]
                    : [
                        { value: 'on', label: 'On' },
                        { value: 'off', label: 'Off' },
                      ]
                }
                value={switchValue}
                onChange={setSwitchValue}
              />
            </Field>
          )}

          <Field
            label={kind === 'down' ? 'What happened?' : 'Note'}
            htmlFor="registry-note"
            error={showError('note')}
            hint={
              kind === 'down' && !chosenReason?.needsNote
                ? 'Optional. Add anything the next person should know.'
                : kind !== 'down'
                  ? 'Optional.'
                  : undefined
            }
          >
            <Textarea
              id="registry-note"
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
        title={confirmTitle}
        tone={kind === 'down' ? 'warning' : kind === 'up' ? 'success' : 'info'}
        icon={copy.icon}
        confirmLabel={copy.confirmLabel}
        pending={mutation.isPending}
        body={<ConfirmSummary title={site.siteName} meta={`${timeText} WAT`} rows={summaryRows} />}
        onConfirm={() => void handleConfirm()}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  )
}
