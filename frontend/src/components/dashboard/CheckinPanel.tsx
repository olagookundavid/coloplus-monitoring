import { useMemo, useState, type FormEvent } from 'react'
import { CheckCircleIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline'

import {
  useDowntimeReasons,
  useNow,
  usePermissions,
  useRecordCheckinMutation,
  useSiteCheckins,
} from '../../hooks'
import { AuthApiError } from '../../services'
import type { RegistryBoardSite } from '../../types'
import { dayStartMs, formatDateTimeWAT, formatMinutesWords, toast, watToday } from '../../utils'
import {
  AlertBanner,
  Button,
  Field,
  IconButton,
  Input,
  SegmentedToggle,
  SidePanel,
  Textarea,
} from '../ui'
import { DowntimeCauseFields } from './DowntimeCauseFields'

export interface CheckinPanelProps {
  site: Pick<RegistryBoardSite, 'siteId' | 'siteName'>
  onClose: () => void
}

// The longest stretch one check-in can vouch for (domain.MaxCheckinSpan).
const MAX_SPAN_MS = 48 * 3_600_000
// Downtime older than this, entered by someone who cannot approve, waits.
const LATE_ENTRY_HOURS = 6

interface DowntimeRow {
  key: number
  from: string
  to: string
  component: string
  reasonCode: string
  note: string
}

function localDatetimeValue(ms: number): string {
  const offsetMs = new Date(ms).getTimezoneOffset() * 60000
  return new Date(ms - offsetMs).toISOString().slice(0, 16)
}

function parseLocal(value: string): number {
  return value ? new Date(value).getTime() : Number.NaN
}

function newClientKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

// A check-in (DECISIONS 106): someone vouches that the site was UP from where
// it was last tracked until now (or an earlier time), and reports any downtime
// inside that stretch in the same go. Staff only. Mounted fresh for each open,
// which gives each its own client_key.
export function CheckinPanel({ site, onClose }: CheckinPanelProps) {
  const nowMs = useNow()
  const canApprove = usePermissions().can('registry.approve')
  const checkinsQuery = useSiteCheckins(site.siteId)
  const reasonsQuery = useDowntimeReasons(true)
  const mutation = useRecordCheckinMutation()

  const [clientKey] = useState(newClientKey)
  const [when, setWhen] = useState<'now' | 'earlier'>('now')
  const [to, setTo] = useState(() => localDatetimeValue(Date.now()))
  const [note, setNote] = useState('')
  const [rows, setRows] = useState<DowntimeRow[]>([])
  const [submitted, setSubmitted] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const reasons = useMemo(
    () => (reasonsQuery.data ?? []).filter((reason) => reason.active),
    [reasonsQuery.data]
  )

  const toMs = when === 'now' ? nowMs : parseLocal(to)
  const trackedUntil = checkinsQuery.data?.trackedUntil ?? null
  const naturalStart = trackedUntil
    ? Date.parse(trackedUntil)
    : dayStartMs(watToday(new Date(toMs || nowMs)))
  const clamped = toMs - naturalStart > MAX_SPAN_MS
  const spanStart = clamped ? toMs - MAX_SPAN_MS : naturalStart

  function rowErrors(row: DowntimeRow): Partial<Record<keyof DowntimeRow, string>> {
    const found: Partial<Record<keyof DowntimeRow, string>> = {}
    const f = parseLocal(row.from)
    const t = parseLocal(row.to)
    if (Number.isNaN(f)) found.from = 'Enter when the site went down.'
    else if (f < spanStart - 60_000) found.from = 'This is before the stretch being checked in.'
    if (Number.isNaN(t)) found.to = 'Enter when it came back.'
    else if (!Number.isNaN(f) && t <= f) found.to = 'This has to be after the time it went down.'
    else if (t > toMs + 60_000) found.to = 'This is after the time the site is checked in up to.'
    if (!row.component) found.component = 'Choose what failed.'
    if (!row.reasonCode) found.reasonCode = 'Choose the fault.'
    const reason = reasons.find((r) => r.code === row.reasonCode)
    if (reason?.needsNote && row.note.trim() === '')
      found.note = 'Say what happened for this reason.'
    return found
  }

  const toError =
    when === 'earlier'
      ? Number.isNaN(toMs)
        ? 'Enter the time the site was last seen up.'
        : toMs > nowMs + 60_000
          ? 'This cannot be in the future.'
          : trackedUntil && toMs <= Date.parse(trackedUntil)
            ? 'That time is already checked in.'
            : undefined
      : undefined
  const hasErrors = Boolean(toError) || rows.some((row) => Object.keys(rowErrors(row)).length > 0)
  const lateDowntime =
    !canApprove &&
    rows.some((row) => {
      const f = parseLocal(row.from)
      return !Number.isNaN(f) && nowMs - f > LATE_ENTRY_HOURS * 3_600_000
    })

  function updateRow(key: number, change: Partial<DowntimeRow>) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)))
  }

  function addRow() {
    const start = Math.max(spanStart, toMs - 2 * 3_600_000)
    setRows((current) => [
      ...current,
      {
        key: Date.now(),
        from: localDatetimeValue(start),
        to: localDatetimeValue(Math.min(start + 30 * 60_000, toMs)),
        component: '',
        reasonCode: '',
        note: '',
      },
    ])
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
    setFormError(null)
    if (hasErrors) return
    try {
      const result = await mutation.mutateAsync({
        siteId: site.siteId,
        to: when === 'earlier' ? new Date(toMs).toISOString() : undefined,
        note: note.trim() || undefined,
        clientKey,
        outages: rows.map((row) => ({
          from: new Date(parseLocal(row.from)).toISOString(),
          to: new Date(parseLocal(row.to)).toISOString(),
          reasonCode: row.reasonCode,
          note: row.note.trim() || undefined,
        })),
      })
      const parts = [
        `${site.siteName} is checked in as UP to ${formatDateTimeWAT(result.checkin.coversTo)}.`,
      ]
      if (result.checkin.clamped) {
        parts.push('Only the last 48 hours could be vouched for; the time before stays unverified.')
      }
      if (result.pendingOutages > 0) {
        parts.push(
          `${result.pendingOutages === 1 ? 'The downtime waits' : `${result.pendingOutages} downtimes wait`} for a supervisor.`
        )
      }
      toast.success(parts.join(' '))
      onClose()
    } catch (error) {
      setFormError(
        error instanceof AuthApiError ? error.message : 'Something went wrong. Try again.'
      )
    }
  }

  return (
    <SidePanel
      open
      onClose={onClose}
      eyebrow="Check-in"
      title={`Site is up: ${site.siteName}`}
      subtitle="Say that the site was UP from where it was last checked in until now, and add any downtime in that stretch."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="checkin-form"
            variant="success"
            icon={CheckCircleIcon}
            loading={mutation.isPending}
          >
            Site is up
          </Button>
        </>
      }
    >
      <form id="checkin-form" noValidate onSubmit={handleSubmit} className="flex flex-col gap-5">
        {formError && (
          <div
            role="alert"
            className="rounded-lg border border-danger bg-danger-50 p-3 text-sm text-danger-600"
          >
            {formError}
          </div>
        )}

        <Field label="Up until">
          <SegmentedToggle
            aria-label="Up until"
            options={[
              { value: 'now', label: 'Now' },
              { value: 'earlier', label: 'An earlier time' },
            ]}
            value={when}
            onChange={setWhen}
          />
        </Field>
        {when === 'earlier' && (
          <Field
            label="Last seen up at"
            htmlFor="checkin-to"
            error={submitted ? toError : undefined}
          >
            <Input
              id="checkin-to"
              type="datetime-local"
              value={to}
              max={localDatetimeValue(nowMs)}
              invalid={submitted && Boolean(toError)}
              onChange={(event) => setTo(event.target.value)}
            />
          </Field>
        )}

        <div className="rounded-lg bg-surface-subtle p-3 text-sm text-text">
          {checkinsQuery.isLoading ? (
            'Finding where the site was last checked in…'
          ) : Number.isNaN(toMs) ? (
            'Choose the time the site was last seen up.'
          ) : (
            <>
              This vouches for{' '}
              <strong>
                {formatDateTimeWAT(new Date(spanStart).toISOString())} to{' '}
                {when === 'now' ? 'now' : formatDateTimeWAT(new Date(toMs).toISOString())}
              </strong>{' '}
              ({formatMinutesWords((toMs - spanStart) / 60_000)}).{' '}
              {trackedUntil
                ? 'It starts where the last check-in ended.'
                : 'The site was never checked in, so it starts at midnight today.'}
              {clamped && (
                <span className="mt-1 block text-text-muted">
                  One check-in covers at most 48 hours: the time before stays unverified. It still
                  reads UP.
                </span>
              )}
            </>
          )}
        </div>

        <section className="flex flex-col gap-3" aria-label="Downtime in this stretch">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-text">Downtime in this stretch</h3>
            <Button
              variant="outline"
              size="sm"
              icon={PlusIcon}
              className="min-h-11"
              onClick={addRow}
            >
              Add downtime
            </Button>
          </div>
          {rows.length === 0 ? (
            <p className="text-sm text-text-muted">
              None. If the site was down at any point in this stretch, add it here so it is recorded
              with its cause.
            </p>
          ) : (
            rows.map((row, index) => {
              const errors = submitted ? rowErrors(row) : {}
              return (
                <div
                  key={row.key}
                  className="flex flex-col gap-3 rounded-lg border border-border p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium text-text">Downtime {index + 1}</p>
                    <IconButton
                      icon={TrashIcon}
                      label={`Remove downtime ${index + 1}`}
                      variant="danger"
                      onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field
                      label="Went down at"
                      htmlFor={`checkin-down-${row.key}`}
                      error={errors.from}
                    >
                      <Input
                        id={`checkin-down-${row.key}`}
                        type="datetime-local"
                        value={row.from}
                        invalid={Boolean(errors.from)}
                        onChange={(event) => updateRow(row.key, { from: event.target.value })}
                      />
                    </Field>
                    <Field label="Came back at" htmlFor={`checkin-up-${row.key}`} error={errors.to}>
                      <Input
                        id={`checkin-up-${row.key}`}
                        type="datetime-local"
                        value={row.to}
                        invalid={Boolean(errors.to)}
                        onChange={(event) => updateRow(row.key, { to: event.target.value })}
                      />
                    </Field>
                  </div>
                  <DowntimeCauseFields
                    reasons={reasons}
                    loading={reasonsQuery.isLoading}
                    component={row.component}
                    reasonCode={row.reasonCode}
                    generatorRunning="no"
                    componentError={errors.component}
                    reasonError={errors.reasonCode}
                    onComponent={(code) => updateRow(row.key, { component: code, reasonCode: '' })}
                    onReason={(code) => updateRow(row.key, { reasonCode: code })}
                    onGeneratorRunning={() => undefined}
                    onBlur={() => undefined}
                    hideGenerator
                  />
                  <Field
                    label="What happened?"
                    htmlFor={`checkin-note-${row.key}`}
                    error={errors.note}
                  >
                    <Textarea
                      id={`checkin-note-${row.key}`}
                      value={row.note}
                      invalid={Boolean(errors.note)}
                      onChange={(event) => updateRow(row.key, { note: event.target.value })}
                    />
                  </Field>
                </div>
              )
            })
          )}
          {lateDowntime && (
            <AlertBanner
              tone="info"
              title={`Downtime more than ${LATE_ENTRY_HOURS} hours ago waits for a supervisor.`}
              description="The check-in is saved now; that downtime counts once a supervisor approves it."
            />
          )}
        </section>

        <Field
          label="Note"
          htmlFor="checkin-note"
          hint="Optional and for Coloplus only. The customer never sees it."
        >
          <Textarea
            id="checkin-note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
      </form>
    </SidePanel>
  )
}
