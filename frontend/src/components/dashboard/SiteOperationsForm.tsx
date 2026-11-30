import { useState, type FormEvent } from 'react'

import { useSiteOperations, useUpdateSiteOperationsMutation } from '../../hooks'
import { AuthApiError } from '../../services'
import type { SiteOperations } from '../../types'
import {
  parseOptionalNumber,
  siteOperationsErrors,
  toast,
  type SiteOperationsFormValues,
} from '../../utils'
import { SkeletonListItems } from '../skeletons'
import { AlertBanner, Button, Field, Input } from '../ui'

export interface SiteOperationsFormProps {
  siteId: string
  /** The registry start date is set by anyone who may configure the site
      (supervisors and administrators): it decides when its reports start coming
      from the registry. */
  canEditStartDate: boolean
}

function toFormValues(ops: SiteOperations): SiteOperationsFormValues {
  const text = (n: number | null) => (n === null ? '' : String(n))
  return {
    consumptionLph: text(ops.consumptionLph),
    tankCapacityLitres: text(ops.tankCapacityLitres),
    fuelThresholdLitres: text(ops.fuelThresholdLitres),
    voltageMin: text(ops.voltageMin),
    voltageMax: text(ops.voltageMax),
    registryStartedOn: ops.registryStartedOn ?? '',
  }
}

interface FieldsProps extends SiteOperationsFormProps {
  initial: SiteOperations
}

function OperationsFields({ siteId, canEditStartDate, initial }: FieldsProps) {
  const mutation = useUpdateSiteOperationsMutation()
  const [values, setValues] = useState<SiteOperationsFormValues>(() => toFormValues(initial))
  const [submitted, setSubmitted] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const errors = siteOperationsErrors(values)

  function change(field: keyof SiteOperationsFormValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
    setFormError(null)
    if (Object.keys(errors).length > 0) return
    try {
      await mutation.mutateAsync({
        siteId,
        values: {
          consumptionLph: parseOptionalNumber(values.consumptionLph),
          tankCapacityLitres: parseOptionalNumber(values.tankCapacityLitres),
          fuelThresholdLitres: parseOptionalNumber(values.fuelThresholdLitres),
          voltageMin: parseOptionalNumber(values.voltageMin),
          voltageMax: parseOptionalNumber(values.voltageMax),
          registryStartedOn: values.registryStartedOn || null,
        },
      })
      toast.success('Operating values saved.')
    } catch (error) {
      setFormError(error instanceof AuthApiError ? error.message : 'Could not save these values.')
    }
  }

  const shown = (field: keyof SiteOperationsFormValues) => (submitted ? errors[field] : undefined)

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

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          label="Fuel used per hour (litres)"
          htmlFor="ops-lph"
          error={shown('consumptionLph')}
          hint="While the generator runs. Fuel use is worked out from this."
        >
          <Input
            id="ops-lph"
            inputMode="decimal"
            value={values.consumptionLph}
            invalid={Boolean(shown('consumptionLph'))}
            onChange={(event) => change('consumptionLph', event.target.value)}
          />
        </Field>
        <Field label="Tank size (litres)" htmlFor="ops-tank" error={shown('tankCapacityLitres')}>
          <Input
            id="ops-tank"
            inputMode="decimal"
            value={values.tankCapacityLitres}
            invalid={Boolean(shown('tankCapacityLitres'))}
            onChange={(event) => change('tankCapacityLitres', event.target.value)}
          />
        </Field>
        <Field
          label="Low-fuel threshold (litres)"
          htmlFor="ops-threshold"
          error={shown('fuelThresholdLitres')}
          hint="An alert goes out when the estimate reaches this level."
        >
          <Input
            id="ops-threshold"
            inputMode="decimal"
            value={values.fuelThresholdLitres}
            invalid={Boolean(shown('fuelThresholdLitres'))}
            onChange={(event) => change('fuelThresholdLitres', event.target.value)}
          />
        </Field>
        <div className="hidden sm:block" aria-hidden="true" />
        <Field label="Lowest voltage (V)" htmlFor="ops-vmin" error={shown('voltageMin')}>
          <Input
            id="ops-vmin"
            inputMode="decimal"
            value={values.voltageMin}
            invalid={Boolean(shown('voltageMin'))}
            onChange={(event) => change('voltageMin', event.target.value)}
          />
        </Field>
        <Field
          label="Highest voltage (V)"
          htmlFor="ops-vmax"
          error={shown('voltageMax')}
          hint="The hourly readings are simulated and stay between these two values."
        >
          <Input
            id="ops-vmax"
            inputMode="decimal"
            value={values.voltageMax}
            invalid={Boolean(shown('voltageMax'))}
            onChange={(event) => change('voltageMax', event.target.value)}
          />
        </Field>
      </div>

      <Field
        label="Registry start date"
        htmlFor="ops-start"
        hint={
          canEditStartDate
            ? 'From this date each day closes by itself at midnight from the registry; earlier days are typed by hand.'
            : 'Set by an administrator. From this date each day closes by itself at midnight from the registry.'
        }
      >
        <Input
          id="ops-start"
          type="date"
          value={values.registryStartedOn}
          disabled={!canEditStartDate}
          onChange={(event) => change('registryStartedOn', event.target.value)}
        />
      </Field>

      <div>
        <Button type="submit" loading={mutation.isPending}>
          Save operating values
        </Button>
      </div>
    </form>
  )
}

export function SiteOperationsForm({ siteId, canEditStartDate }: SiteOperationsFormProps) {
  const query = useSiteOperations(siteId)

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
        title="Could not load the operating values."
        description="Try again in a moment."
      />
    )
  }
  // Keyed on the saved values so a refetch after saving shows what the
  // server holds, without overwriting what someone is typing mid-edit.
  return (
    <OperationsFields
      key={JSON.stringify(query.data)}
      siteId={siteId}
      canEditStartDate={canEditStartDate}
      initial={query.data}
    />
  )
}
