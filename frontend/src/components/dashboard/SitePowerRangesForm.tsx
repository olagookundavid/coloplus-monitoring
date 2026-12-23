import { useState, type FormEvent } from 'react'

import { usePowerRanges, useSavePowerRangesMutation } from '../../hooks'
import { AuthApiError } from '../../services'
import type { PowerRanges } from '../../types'
import {
  periodHours,
  powerRangesErrors,
  readingEveryPhrase,
  toast,
  type PowerRangesFormValues,
} from '../../utils'
import { SkeletonListItems } from '../skeletons'
import { AlertBanner, Button, Field, Input, StatusBadge } from '../ui'

export interface SitePowerRangesFormProps {
  siteId: string
}

function toFormValues(ranges: PowerRanges): PowerRangesFormValues {
  const text = (n: number | null) => (n === null ? '' : String(n))
  const values: PowerRangesFormValues = {}
  for (const p of ranges.periods) values[p.period] = { min: text(p.minKw), max: text(p.maxKw) }
  return values
}

// The server works out amps from the saved kW (the divisor is the system's), so
// the hint shows them only while the box still holds the saved value; once
// someone types a new one, the saved amps would be wrong beside it.
function ampsHint(typed: string | undefined, savedKw: number | null, savedAmps: number | null) {
  const unchanged = savedKw !== null && typed?.trim() !== '' && Number(typed) === savedKw
  if (unchanged && savedAmps !== null) return `Works out to ${savedAmps.toFixed(2)} A`
  return 'Amps are worked out when you save'
}

function RangeFields({ siteId, initial }: { siteId: string; initial: PowerRanges }) {
  const mutation = useSavePowerRangesMutation()
  const [values, setValues] = useState<PowerRangesFormValues>(() => toFormValues(initial))
  const [submitted, setSubmitted] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const errors = powerRangesErrors(initial.periods, values)

  function change(period: string, side: 'min' | 'max', value: string) {
    setValues((current) => ({
      ...current,
      [period]: { min: '', max: '', ...current[period], [side]: value },
    }))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
    setFormError(null)
    if (Object.keys(errors).length > 0) return
    try {
      await mutation.mutateAsync({
        siteId,
        periods: initial.periods.map((p) => ({
          period: p.period,
          minKw: Number(values[p.period]?.min),
          maxKw: Number(values[p.period]?.max),
        })),
      })
      toast.success('kW ranges saved.')
    } catch (error) {
      setFormError(error instanceof AuthApiError ? error.message : 'Could not save these ranges.')
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-4">
      {formError && (
        <div
          role="alert"
          className="rounded-lg border border-danger bg-danger-50 p-3 text-sm text-danger-600"
        >
          {formError}
        </div>
      )}

      <ul className="flex flex-col gap-3">
        {initial.periods.map((p) => {
          const error = submitted ? errors[p.period] : undefined
          return (
            <li key={p.period} className="rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h4 className="text-sm font-semibold text-text">{p.label}</h4>
                <p className="text-xs text-text-muted">{periodHours(p)} (Lagos time)</p>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field
                  label="Lowest kW"
                  htmlFor={`kw-${p.period}-min`}
                  hint={ampsHint(values[p.period]?.min, p.minKw, p.minAmps)}
                >
                  <Input
                    id={`kw-${p.period}-min`}
                    inputMode="decimal"
                    value={values[p.period]?.min ?? ''}
                    invalid={Boolean(error)}
                    onChange={(event) => change(p.period, 'min', event.target.value)}
                  />
                </Field>
                <Field
                  label="Highest kW"
                  htmlFor={`kw-${p.period}-max`}
                  hint={ampsHint(values[p.period]?.max, p.maxKw, p.maxAmps)}
                >
                  <Input
                    id={`kw-${p.period}-max`}
                    inputMode="decimal"
                    value={values[p.period]?.max ?? ''}
                    invalid={Boolean(error)}
                    onChange={(event) => change(p.period, 'max', event.target.value)}
                  />
                </Field>
              </div>
              {error && <p className="mt-2 text-sm text-danger-600">{error}</p>}
            </li>
          )
        })}
      </ul>

      <div>
        <Button type="submit" loading={mutation.isPending}>
          Save kW ranges
        </Button>
      </div>
    </form>
  )
}

// A site's lowest and highest kW for each of the five fixed parts of the day. The
// hours are the system's and are shown, not edited; the amps beside each value are
// worked out by the system from the saved kW. A site cannot go live without all
// five (DECISIONS 101).
export function SitePowerRangesForm({ siteId }: SitePowerRangesFormProps) {
  const query = usePowerRanges(siteId)

  if (query.isLoading) {
    return (
      <ul className="flex flex-col gap-2">
        <SkeletonListItems count={3} withBadge={false} />
      </ul>
    )
  }
  if (query.isError || !query.data) {
    return (
      <AlertBanner
        tone="warning"
        title="Could not load the kW ranges."
        description="Try again in a moment."
      />
    )
  }
  const ranges = query.data
  return (
    <section className="flex flex-col gap-3" aria-label="kW ranges">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold text-text">kW ranges</h3>
        <StatusBadge
          label={ranges.complete ? 'All five set' : 'Not set yet'}
          tone={ranges.complete ? 'success' : 'warning'}
        />
      </div>
      <p className="text-sm text-text-muted">
        The lowest and highest kW this site draws in each part of the day. Every reading stays
        inside the range for its hours. Amps and energy are worked out by the system, so they are
        never entered. A reading is made {readingEveryPhrase(ranges.readingIntervalMinutes)}; that
        is set once for the whole system, not for each site.
      </p>
      {!ranges.complete && (
        <p className="text-sm text-text-muted">
          A site cannot be handed over for inspection or made active until all five ranges are set.
        </p>
      )}
      {/* Keyed on the saved values so what the server holds shows after saving,
          without overwriting what someone is typing mid-edit. */}
      <RangeFields key={JSON.stringify(ranges)} siteId={siteId} initial={ranges} />
    </section>
  )
}
