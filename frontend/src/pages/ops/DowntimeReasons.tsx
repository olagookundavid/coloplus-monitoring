import { useMemo, useState, type FormEvent } from 'react'
import { ArrowPathIcon, NoSymbolIcon, PlusIcon } from '@heroicons/react/24/outline'

import { DashboardPageHeader } from '../../components/dashboard'
import { SkeletonListItems } from '../../components/skeletons'
import {
  AlertBanner,
  Button,
  Checkbox,
  ConfirmDialog,
  ConfirmSummary,
  DataTable,
  Field,
  Input,
  RowActions,
  Select,
  SidePanel,
  StatusBadge,
  type Column,
} from '../../components/ui'
import {
  useAllDowntimeReasons,
  useCreateDowntimeReasonMutation,
  useUpdateDowntimeReasonMutation,
} from '../../hooks'
import { AuthApiError } from '../../services'
import {
  DOWNTIME_COMPONENTS,
  DOWNTIME_COMPONENT_LABELS,
  type DowntimeComponent,
  type DowntimeReason,
  type IncidentCategory,
} from '../../types'
import { toast } from '../../utils'

const NO_REASONS: DowntimeReason[] = []

// Where an incident for a DOWN with this reason is filed. The same nine the
// incident form offers.
const CATEGORY_LABELS: Record<IncidentCategory, string> = {
  grid_loss: 'Grid power loss',
  building_supply_loss: 'Building supply loss',
  generator_failure: 'Generator failure',
  low_fuel: 'Low fuel',
  battery_failure: 'Battery failure',
  rectifier_fault: 'Rectifier fault',
  electrical_fault: 'Electrical fault',
  access_restriction: 'Access issue',
  other: 'Other',
}
const CATEGORIES = Object.keys(CATEGORY_LABELS) as IncidentCategory[]
const SUBGROUPS = ['Mechanical', 'Electrical']
const MAX_LABEL = 120

interface FormValues {
  component: DowntimeComponent
  subgroup: string
  label: string
  needsNote: boolean
  incidentCategory: IncidentCategory
}

const INITIAL: FormValues = {
  component: 'generator',
  subgroup: 'Mechanical',
  label: '',
  needsNote: false,
  incidentCategory: 'generator_failure',
}

function categoryLabel(value?: string): string {
  return value ? (CATEGORY_LABELS[value as IncidentCategory] ?? value) : '—'
}

// The list of faults a person chooses from when they mark a site DOWN. Adding
// one offers it at once; retiring one only stops it being offered, so every
// entry already made with it keeps its words.
export function DowntimeReasons() {
  const reasonsQuery = useAllDowntimeReasons()
  const createMutation = useCreateDowntimeReasonMutation()
  const updateMutation = useUpdateDowntimeReasonMutation()
  const reasons = reasonsQuery.data ?? NO_REASONS

  const [panelOpen, setPanelOpen] = useState(false)
  const [values, setValues] = useState<FormValues>(INITIAL)
  const [submitted, setSubmitted] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [toggling, setToggling] = useState<DowntimeReason | null>(null)

  const label = values.label.trim()
  const labelError = !label
    ? 'Give the fault a short name.'
    : label.length > MAX_LABEL
      ? `Keep it to ${MAX_LABEL} characters.`
      : reasons.some((r) => r.component === values.component && r.label.toLowerCase() === label.toLowerCase())
        ? 'This component already has a fault with that name.'
        : undefined

  function change<K extends keyof FormValues>(key: K, value: FormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }))
  }

  function close() {
    setPanelOpen(false)
    setValues(INITIAL)
    setSubmitted(false)
    setFormError(null)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
    setFormError(null)
    if (labelError) return
    try {
      await createMutation.mutateAsync({
        component: values.component,
        subgroup: values.component === 'generator' ? values.subgroup : undefined,
        label,
        needsNote: values.needsNote,
        incidentCategory: values.incidentCategory,
      })
      toast.success(`"${label}" is now offered when a site is marked DOWN.`)
      close()
    } catch (error) {
      setFormError(error instanceof AuthApiError ? error.message : 'Could not add that reason.')
    }
  }

  async function confirmToggle() {
    if (!toggling) return
    const retiring = toggling.active
    try {
      await updateMutation.mutateAsync({
        code: toggling.code,
        label: toggling.label,
        needsNote: toggling.needsNote,
        active: !retiring,
      })
      toast.success(
        retiring
          ? `"${toggling.label}" is retired. Old entries keep it.`
          : `"${toggling.label}" is offered again.`
      )
      setToggling(null)
    } catch (error) {
      toast.error(error instanceof AuthApiError ? error.message : 'Could not change that reason.')
    }
  }

  const columns: Column<DowntimeReason>[] = useMemo(
    () => [
      {
        header: 'Fault',
        accessor: (r) => r.label,
        cell: (r) => (
          <div>
            <p className="font-medium text-text">{r.label}</p>
            {r.subgroup && <p className="text-xs text-text-muted">{r.subgroup}</p>}
          </div>
        ),
      },
      {
        header: 'Filed as',
        accessor: (r) => categoryLabel(r.incidentCategory),
      },
      {
        header: 'Needs a description',
        accessor: (r) => (r.needsNote ? 'Yes' : 'No'),
      },
      {
        header: 'Status',
        accessor: (r) => (r.active ? 'Offered' : 'Retired'),
        cell: (r) => (
          <StatusBadge
            label={r.active ? 'Offered' : 'Retired'}
            tone={r.active ? 'success' : 'neutral'}
          />
        ),
      },
      {
        header: 'Actions',
        align: 'right',
        accessor: () => '',
        sortable: false,
        cell: (r) => (
          <RowActions
            label={`Actions for ${r.label}`}
            actions={[
              r.active
                ? { label: 'Retire', icon: NoSymbolIcon, tone: 'danger', onClick: () => setToggling(r) }
                : { label: 'Offer again', icon: ArrowPathIcon, onClick: () => setToggling(r) },
            ]}
          />
        ),
      },
    ],
    []
  )

  const byComponent = DOWNTIME_COMPONENTS.map((component) => ({
    component,
    rows: reasons.filter((r) => r.component === component),
  })).filter((group) => group.rows.length > 0)

  return (
    <div className="flex flex-col gap-6">
      <DashboardPageHeader
        title="Downtime reasons"
        subtitle="The faults a reporter chooses from when a site goes DOWN, by component. The fault decides which kind of incident is opened."
        actions={
          <Button icon={PlusIcon} onClick={() => setPanelOpen(true)}>
            Add reason
          </Button>
        }
      />

      {reasonsQuery.isError && (
        <AlertBanner
          tone="warning"
          title="Could not load the reasons."
          description="Try refreshing the page."
        />
      )}

      {reasonsQuery.isLoading ? (
        <SkeletonListItems count={4} />
      ) : reasons.length === 0 && !reasonsQuery.isError ? (
        <AlertBanner
          tone="info"
          title="No reasons yet"
          description="Without any, nobody can mark a site DOWN. Add the first one."
          action={{ label: 'Add reason', onClick: () => setPanelOpen(true) }}
        />
      ) : (
        byComponent.map(({ component, rows }) => (
          <section key={component} className="flex flex-col gap-2">
            <h3 className="text-base font-semibold text-text">
              {DOWNTIME_COMPONENT_LABELS[component]} ({rows.filter((r) => r.active).length} offered)
            </h3>
            <DataTable
              data={rows}
              columns={columns}
              getRowId={(r) => r.code}
              searchable={false}
              paginated={false}
              compact
              emptyMessage="Nothing here."
            />
          </section>
        ))
      )}

      <SidePanel
        open={panelOpen}
        onClose={close}
        eyebrow="Downtime reasons"
        title="Add a reason"
        subtitle="It is offered straight away in the Mark DOWN form."
        footer={
          <>
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" form="downtime-reason-form" loading={createMutation.isPending}>
              Add reason
            </Button>
          </>
        }
      >
        <form id="downtime-reason-form" noValidate onSubmit={handleSubmit} className="flex flex-col gap-4">
          {formError && (
            <div
              role="alert"
              className="rounded-lg border border-danger bg-danger-50 p-3 text-sm text-danger-600"
            >
              {formError}
            </div>
          )}

          <Field label="Component" htmlFor="reason-component">
            <Select
              id="reason-component"
              value={values.component}
              onChange={(event) => {
                const component = event.target.value as DowntimeComponent
                change('component', component)
              }}
            >
              {DOWNTIME_COMPONENTS.map((c) => (
                <option key={c} value={c}>
                  {DOWNTIME_COMPONENT_LABELS[c]}
                </option>
              ))}
            </Select>
          </Field>

          {values.component === 'generator' && (
            <Field label="Kind of generator fault" htmlFor="reason-subgroup">
              <Select
                id="reason-subgroup"
                value={values.subgroup}
                onChange={(event) => change('subgroup', event.target.value)}
              >
                {SUBGROUPS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          <Field
            label="Fault"
            htmlFor="reason-label"
            error={submitted ? labelError : undefined}
            hint="What the reporter sees, for example “Exhaust fault”."
          >
            <Input
              id="reason-label"
              value={values.label}
              invalid={submitted && Boolean(labelError)}
              onChange={(event) => change('label', event.target.value)}
            />
          </Field>

          <Field
            label="Incident it opens"
            htmlFor="reason-category"
            hint="The kind of incident filed when a site is marked DOWN for this fault."
          >
            <Select
              id="reason-category"
              value={values.incidentCategory}
              onChange={(event) => change('incidentCategory', event.target.value as IncidentCategory)}
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </option>
              ))}
            </Select>
          </Field>

          <Checkbox
            label="The reporter must describe what happened"
            hint="Use for faults that need explaining, such as “Other”."
            checked={values.needsNote}
            onChange={(event) => change('needsNote', event.target.checked)}
          />
        </form>
      </SidePanel>

      <ConfirmDialog
        open={toggling !== null}
        title={toggling?.active ? 'Retire this reason?' : 'Offer this reason again?'}
        description={
          toggling?.active
            ? 'It stops being offered when a site is marked DOWN. Every entry already made with it keeps it, and it can be offered again later.'
            : 'It will be offered again when a site is marked DOWN.'
        }
        body={
          toggling && (
            <ConfirmSummary
              title={toggling.label}
              meta={
                DOWNTIME_COMPONENT_LABELS[toggling.component as DowntimeComponent] ??
                toggling.component
              }
              rows={[{ label: 'Filed as', value: categoryLabel(toggling.incidentCategory) }]}
            />
          )
        }
        confirmLabel={toggling?.active ? 'Retire' : 'Offer again'}
        tone="warning"
        pending={updateMutation.isPending}
        onConfirm={() => void confirmToggle()}
        onCancel={() => setToggling(null)}
      />
    </div>
  )
}
