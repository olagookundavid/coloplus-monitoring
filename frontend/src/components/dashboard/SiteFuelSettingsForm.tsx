import { useState, type FormEvent } from 'react'
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline'

import {
  useFuelSettings,
  useFuelStatus,
  usePermissions,
  useSaveFuelSettingsMutation,
} from '../../hooks'
import { AuthApiError } from '../../services'
import type { FuelSettings } from '../../types'
import {
  fuelSettingsErrors,
  parseOptionalNumber,
  toast,
  type FuelSettingsFormValues,
} from '../../utils'
import { SkeletonListItems } from '../skeletons'
import { AlertBanner, Button, Field, Input } from '../ui'

export interface SiteFuelSettingsFormProps {
  siteId: string
  /** The threshold as the board knows it, for the read-only view (the settings
      route answers only those who may change them). undefined when the board
      has no fuel line for the site, so the threshold is not shown. */
  thresholdLitres?: number | null
}

function toFormValues(settings: FuelSettings): FuelSettingsFormValues {
  const text = (n: number | null) => (n === null ? '' : String(n))
  return {
    consumptionLph: text(settings.consumptionLph),
    tankCapacityLitres: text(settings.tankCapacityLitres),
    fuelThresholdLitres: text(settings.fuelThresholdLitres),
  }
}

function litres(value: number | null): string {
  return value === null ? 'Not set' : `${value.toLocaleString()} L`
}

function SettingsFields({ siteId, initial }: { siteId: string; initial: FuelSettings }) {
  const mutation = useSaveFuelSettingsMutation()
  const [values, setValues] = useState<FuelSettingsFormValues>(() => toFormValues(initial))
  const [submitted, setSubmitted] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const errors = fuelSettingsErrors(values)
  const shown = (field: keyof FuelSettingsFormValues) => (submitted ? errors[field] : undefined)

  function change(field: keyof FuelSettingsFormValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
    setFormError(null)
    if (Object.keys(errors).length > 0) return
    try {
      // A PUT replaces all three, so the ones not changed go back as they are.
      await mutation.mutateAsync({
        siteId,
        settings: {
          consumptionLph: parseOptionalNumber(values.consumptionLph),
          tankCapacityLitres: parseOptionalNumber(values.tankCapacityLitres),
          fuelThresholdLitres: parseOptionalNumber(values.fuelThresholdLitres),
        },
      })
      toast.success('Fuel settings saved.')
    } catch (error) {
      setFormError(
        error instanceof AuthApiError ? error.message : 'Could not save the fuel settings.'
      )
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-4">
      {formError && <AlertBanner tone="danger" icon={ExclamationTriangleIcon} title={formError} />}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field
          label="Fuel used per running hour (litres)"
          htmlFor="fuel-settings-lph"
          error={shown('consumptionLph')}
          hint="The estimate is worked out from this and the generator's running time."
        >
          <Input
            id="fuel-settings-lph"
            inputMode="decimal"
            value={values.consumptionLph}
            invalid={Boolean(shown('consumptionLph'))}
            onChange={(event) => change('consumptionLph', event.target.value)}
          />
        </Field>
        <Field
          label="Tank size (litres)"
          htmlFor="fuel-settings-tank"
          error={shown('tankCapacityLitres')}
          hint="The most the tank holds."
        >
          <Input
            id="fuel-settings-tank"
            inputMode="decimal"
            value={values.tankCapacityLitres}
            invalid={Boolean(shown('tankCapacityLitres'))}
            onChange={(event) => change('tankCapacityLitres', event.target.value)}
          />
        </Field>
        <Field
          label="Low-diesel threshold (litres)"
          htmlFor="fuel-settings-threshold"
          error={shown('fuelThresholdLitres')}
          hint="A low-diesel alert goes out when the estimate reaches this level."
        >
          <Input
            id="fuel-settings-threshold"
            inputMode="decimal"
            value={values.fuelThresholdLitres}
            invalid={Boolean(shown('fuelThresholdLitres'))}
            onChange={(event) => change('fuelThresholdLitres', event.target.value)}
          />
        </Field>
      </div>

      <p className="text-sm text-text-muted">
        Leave a box empty to clear it. The tank's level is not set here: record a tank reading in
        the fuel record and the estimate restarts from it.
      </p>

      <div>
        <Button type="submit" loading={mutation.isPending}>
          Save fuel settings
        </Button>
      </div>
    </form>
  )
}

function ReadOnlySettings({ siteId, thresholdLitres }: SiteFuelSettingsFormProps) {
  const statusQuery = useFuelStatus(siteId)
  const estimate = statusQuery.data?.estimate

  if (statusQuery.isLoading) {
    return (
      <ul className="flex flex-col gap-2">
        <SkeletonListItems count={2} withBadge={false} />
      </ul>
    )
  }
  if (statusQuery.isError || !estimate) {
    return (
      <AlertBanner
        tone="warning"
        title="Could not load the fuel settings."
        description="Try again in a moment."
      />
    )
  }

  const rows: { label: string; value: string }[] = [
    {
      label: 'Fuel used per running hour',
      value: estimate.consumptionLPH > 0 ? `${estimate.consumptionLPH} L/h` : 'Not set',
    },
    { label: 'Tank size', value: litres(estimate.tankCapacityLitres) },
    ...(thresholdLitres !== undefined
      ? [{ label: 'Low-diesel threshold', value: litres(thresholdLitres) }]
      : []),
  ]

  return (
    <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
      {rows.map((row) => (
        <div key={row.label} className="min-w-0">
          <dt className="text-text-muted">{row.label}</dt>
          <dd className="mt-0.5 font-medium break-words text-text">{row.value}</dd>
        </div>
      ))}
    </dl>
  )
}

// A site's fuel settings: litres per running hour, tank size and the low-diesel
// threshold (DECISIONS 100). Editable by whoever holds fuel.configure or
// sites.configure, through PUT /sites/:id/fuel-settings, which touches no other
// operating value; everyone else sees them read-only.
export function SiteFuelSettingsForm({ siteId, thresholdLitres }: SiteFuelSettingsFormProps) {
  const { can } = usePermissions()
  const canEdit = can(['fuel.configure', 'sites.configure'])
  const query = useFuelSettings(siteId, canEdit)

  let body
  if (!canEdit) {
    body = <ReadOnlySettings siteId={siteId} thresholdLitres={thresholdLitres} />
  } else if (query.isLoading) {
    body = (
      <ul className="flex flex-col gap-2">
        <SkeletonListItems count={2} withBadge={false} />
      </ul>
    )
  } else if (query.isError || !query.data) {
    body = (
      <AlertBanner
        tone="warning"
        title="Could not load the fuel settings."
        description="Try again in a moment."
      />
    )
  } else {
    // Keyed on the saved values so a refetch after saving shows what the
    // server holds, without overwriting what someone is typing mid-edit.
    body = <SettingsFields key={JSON.stringify(query.data)} siteId={siteId} initial={query.data} />
  }

  return (
    <section className="rounded-lg border border-border p-4" aria-labelledby="fuel-settings-title">
      <h3 id="fuel-settings-title" className="text-sm font-semibold text-text">
        Fuel settings
      </h3>
      <p className="mt-1 mb-4 text-sm text-text-muted">
        {canEdit
          ? 'How much diesel this site uses, how much its tank holds and when it counts as low.'
          : 'How much diesel this site uses, how much its tank holds and when it counts as low. Only people who manage fuel can change them.'}
      </p>
      {body}
    </section>
  )
}
