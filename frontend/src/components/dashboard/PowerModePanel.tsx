import { useState, type FormEvent } from 'react'
import { BoltIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'

import { useChangePowerModeMutation, useNow, usePermissions } from '../../hooks'
import { AuthApiError } from '../../services'
import type { RegistryBoardSite } from '../../types'
import { formatDateTimeWAT, isOlderThan, toast } from '../../utils'
import { AlertBanner, Button, Field, Input, SidePanel, Textarea } from '../ui'

export interface PowerModePanelProps {
  site: RegistryBoardSite
  onClose: () => void
}

// The rule the backend enforces, the same as for every registry entry: a change
// older than this waits for a supervisor, except when a supervisor makes it.
const LATE_ENTRY_HOURS = 6

// datetime-local works in the browser's local wall-clock time, like the other
// time fields in this app.
function localDatetimeValue(ms: number): string {
  const offsetMs = new Date(ms).getTimezoneOffset() * 60000
  return new Date(ms - offsetMs).toISOString().slice(0, 16)
}

function newClientKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

// "Change power mode": the site's power sources as one choice, the one running
// now outlined, and the person picks the one that is running instead. One save
// writes the generator and grid entries that differ, at one time. Mounted fresh
// for each open (the parent keys it), which gives each open its own client_key.
export function PowerModePanel({ site, onClose }: PowerModePanelProps) {
  const permissions = usePermissions()
  const canApprove = permissions.can('registry.approve')
  const mutation = useChangePowerModeMutation()
  const nowMs = useNow()

  const choices = site.powerSources ?? []
  const current = site.powerMode?.code ?? ''
  const currentLabel = site.powerMode?.label ?? ''

  const [clientKey] = useState(newClientKey)
  const [picked, setPicked] = useState(current)
  const [occurredAt, setOccurredAt] = useState(() => localDatetimeValue(Date.now()))
  const [occurredAtTouched, setOccurredAtTouched] = useState(false)
  const [note, setNote] = useState('')
  const [formError, setFormError] = useState<string | null>(null)

  const pickedLabel = choices.find((choice) => choice.code === picked)?.label ?? ''
  const unchanged = picked === '' || picked === current
  const occurredIso =
    occurredAt && !Number.isNaN(new Date(occurredAt).getTime())
      ? new Date(occurredAt).toISOString()
      : ''
  const isLate = occurredIso !== '' && isOlderThan(occurredIso, LATE_ENTRY_HOURS, nowMs)

  function timeError(): string | undefined {
    if (!occurredIso) return 'Enter the date and time.'
    if (new Date(occurredAt).getTime() > nowMs + 60_000) return 'This cannot be in the future.'
    return undefined
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)
    if (unchanged || timeError()) return
    try {
      const result = await mutation.mutateAsync({
        siteId: site.siteId,
        mode: picked,
        occurredAt: occurredAtTouched ? occurredIso : undefined,
        note: note.trim() || undefined,
        clientKey,
      })
      toast.success(
        result.pending
          ? 'Saved. Waiting for a supervisor to approve it.'
          : `${site.siteName} is now on ${pickedLabel.toLowerCase()}.`
      )
      onClose()
    } catch (error) {
      if (error instanceof AuthApiError && error.status === 409) {
        // The API says why in plain words (already on that mode, a month that is
        // closed). The board refreshes either way.
        toast.info(`${error.message.replace(/\.?$/, '.')} The board is up to date now.`)
        onClose()
        return
      }
      setFormError(
        error instanceof AuthApiError ? error.message : 'Something went wrong. Try again.'
      )
    }
  }

  return (
    <SidePanel
      open
      onClose={onClose}
      eyebrow="Power"
      title={`Change power mode: ${site.siteName}`}
      subtitle="Choose what is running the site now. The generator and grid are recorded for you."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="power-mode-form"
            icon={BoltIcon}
            disabled={unchanged}
            loading={mutation.isPending}
          >
            Save
          </Button>
        </>
      }
    >
      <form
        id="power-mode-form"
        noValidate
        onSubmit={(event) => void handleSubmit(event)}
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

        {choices.length === 0 ? (
          <AlertBanner
            tone="info"
            title="This site has no power sources set."
            description="Ask someone who can edit the site to choose them in its Settings."
          />
        ) : (
          <Field
            label="Running on"
            hint={
              unchanged && current
                ? `Already on ${currentLabel}. Choose another to change it.`
                : current
                  ? `Now on ${currentLabel}.`
                  : 'The registry cannot tell what is running the site yet.'
            }
          >
            <div role="radiogroup" aria-label="Power mode" className="flex flex-col gap-2">
              {choices.map((choice) => {
                const isCurrent = choice.code === current
                const isPicked = choice.code === picked
                return (
                  <button
                    key={choice.code}
                    type="button"
                    role="radio"
                    aria-checked={isPicked}
                    onClick={() => setPicked(choice.code)}
                    className={`flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 rounded-lg border-2 px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                      isPicked
                        ? 'border-primary-600 bg-primary-50'
                        : isCurrent
                          ? 'border-primary-600 bg-surface'
                          : 'border-border bg-surface hover:bg-surface-subtle'
                    }`}
                  >
                    <span className="text-base font-medium text-text">{choice.label}</span>
                    {isCurrent && (
                      <span className="rounded-full border border-primary-600 px-2 py-0.5 text-xs font-medium text-primary-700">
                        Running now
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </Field>
        )}

        <Field label="When did it change?" htmlFor="power-time" error={timeError()}>
          <Input
            id="power-time"
            type="datetime-local"
            value={occurredAt}
            max={localDatetimeValue(nowMs)}
            invalid={Boolean(timeError())}
            onChange={(event) => {
              setOccurredAt(event.target.value)
              setOccurredAtTouched(true)
            }}
          />
        </Field>

        {isLate && !canApprove && (
          <AlertBanner
            tone="info"
            icon={ExclamationTriangleIcon}
            title={`More than ${LATE_ENTRY_HOURS} hours ago: a supervisor must approve this change.`}
            description={`It is saved now and counts once a supervisor approves it${
              occurredIso ? ` (from ${formatDateTimeWAT(occurredIso)})` : ''
            }.`}
          />
        )}

        <Field label="Note" htmlFor="power-note" hint="Optional.">
          <Textarea
            id="power-note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
      </form>
    </SidePanel>
  )
}
