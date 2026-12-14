import { useMemo } from 'react'

import type { DowntimeReason } from '../../types'
import { componentLabel } from '../../utils'
import { Field, SegmentedToggle, Select } from '../ui'

export interface DowntimeCauseFieldsProps {
  reasons: DowntimeReason[]
  loading: boolean
  component: string
  reasonCode: string
  generatorRunning: 'yes' | 'no'
  componentError?: string
  reasonError?: string
  onComponent: (code: string) => void
  onReason: (code: string) => void
  onGeneratorRunning: (value: 'yes' | 'no') => void
  onBlur: (field: 'component' | 'reasonCode') => void
  /** Leave out the generator question (a past outage, which is already over). */
  hideGenerator?: boolean
}

// The real cause of an outage: what failed, then which fault, then whether the
// generator is still running. The same two-level choice as Mark DOWN, used when
// a pending confirmation is confirmed.
export function DowntimeCauseFields({
  reasons,
  loading,
  component,
  reasonCode,
  generatorRunning,
  componentError,
  reasonError,
  onComponent,
  onReason,
  onGeneratorRunning,
  onBlur,
  hideGenerator = false,
}: DowntimeCauseFieldsProps) {
  const components = useMemo(
    () => [...new Set(reasons.map((reason) => reason.component))],
    [reasons]
  )
  // Faults of one component are listed under their subgroup (a generator's
  // Mechanical and Electrical faults); a component without subgroups is one list.
  const faultGroups = useMemo(() => {
    const groups = new Map<string, DowntimeReason[]>()
    for (const fault of reasons.filter((reason) => reason.component === component)) {
      const key = fault.subgroup ?? ''
      groups.set(key, [...(groups.get(key) ?? []), fault])
    }
    return [...groups.entries()]
  }, [reasons, component])

  return (
    <>
      <Field label="What failed?" htmlFor="confirm-component" error={componentError}>
        <Select
          id="confirm-component"
          value={component}
          invalid={Boolean(componentError)}
          disabled={loading}
          onChange={(event) => {
            onComponent(event.target.value)
            onReason('')
          }}
          onBlur={() => onBlur('component')}
        >
          <option value="">{loading ? 'Loading' : 'Choose one'}</option>
          {components.map((code) => (
            <option key={code} value={code}>
              {componentLabel(code)}
            </option>
          ))}
        </Select>
      </Field>

      <Field label="Which fault?" htmlFor="confirm-fault" error={reasonError}>
        <Select
          id="confirm-fault"
          value={reasonCode}
          invalid={Boolean(reasonError)}
          disabled={!component}
          onChange={(event) => onReason(event.target.value)}
          onBlur={() => onBlur('reasonCode')}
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

      {!hideGenerator && (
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
            onChange={onGeneratorRunning}
          />
        </Field>
      )}
    </>
  )
}
