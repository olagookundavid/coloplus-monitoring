import { useState } from 'react'

import { useAlertRecipients, useUpdateAlertRecipientsMutation } from '../../hooks'
import { AuthApiError } from '../../services'
import {
  ALERT_KIND_LABELS,
  ALERT_KIND_TITLES,
  ALERT_MODE_LABELS,
  STAFF_ROLE_LABELS,
  type StaffRole,
  type AlertKind,
  type AlertRecipientMode,
  type AlertRecipientPerson,
  type AlertRecipients,
} from '../../types'
import { toast } from '../../utils'
import { SkeletonListItems } from '../skeletons'
import { Button, MultiSelectDropdown, Select } from '../ui'

export interface AlertRecipientsCardProps {
  siteId: string
  kind: AlertKind
}

const MODES: AlertRecipientMode[] = [
  'supervisors',
  'supervisors_and_reporters',
  'selected',
  'roles',
]
const NO_PEOPLE: AlertRecipientPerson[] = []

// "Dennis (Field officer)": who a person is, in plain words, when the backend
// names their role.
function personLabel(person: AlertRecipientPerson): string {
  const role = person.role ? STAFF_ROLE_LABELS[person.role as StaffRole] : undefined
  return role ? `${person.name} (${role})` : person.name
}

interface BodyProps extends AlertRecipientsCardProps {
  saved: AlertRecipients
  options: AlertRecipientPerson[]
  /** People already chosen who no longer have access to the site. */
  staleIds: Set<string>
}

function RecipientsBody({ siteId, kind, saved, options, staleIds }: BodyProps) {
  const mutation = useUpdateAlertRecipientsMutation()
  const [mode, setMode] = useState<AlertRecipientMode>(saved.mode)
  const [userIds, setUserIds] = useState<string[]>(saved.userIds)
  const [roleIds, setRoleIds] = useState<string[]>(saved.roleIds)
  const [formError, setFormError] = useState<string | null>(null)

  async function save() {
    setFormError(null)
    if (mode === 'selected' && userIds.length === 0) {
      setFormError('Choose at least one person, or pick one of the other options.')
      return
    }
    if (mode === 'roles' && roleIds.length === 0) {
      setFormError('Choose at least one role, or pick one of the other options.')
      return
    }
    try {
      await mutation.mutateAsync({ siteId, kind, mode, userIds, roleIds })
      toast.success(`${ALERT_KIND_LABELS[kind]} recipients saved.`)
    } catch (error) {
      setFormError(error instanceof AuthApiError ? error.message : 'Could not save this.')
    }
  }

  // What the saved setting reaches today, as the server worked it out; a
  // change that is not saved yet says so instead of guessing.
  const unchanged =
    mode === saved.mode &&
    (mode !== 'selected' || sameIds(userIds, saved.userIds)) &&
    (mode !== 'roles' || sameIds(roleIds, saved.roleIds))
  const reaches = unchanged
    ? saved.resolved.map(personLabel)
    : mode === 'selected'
      ? options.filter((person) => userIds.includes(person.id)).map(personLabel)
      : null
  const emailedNow = saved.resolved.map(personLabel)

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-text">
        <span className="font-medium">Emailed now: </span>
        {emailedNow.length === 0 ? (
          <span className="text-text-muted">nobody</span>
        ) : (
          emailedNow.join(', ')
        )}
      </p>
      <Select
        aria-label={`Who is emailed ${ALERT_KIND_TITLES[kind].toLowerCase()}`}
        value={mode}
        onChange={(event) => setMode(event.target.value as AlertRecipientMode)}
      >
        {MODES.map((value) => (
          <option key={value} value={value}>
            {ALERT_MODE_LABELS[value]}
          </option>
        ))}
      </Select>

      {mode === 'roles' && (
        <div className="flex flex-col gap-1.5">
          <MultiSelectDropdown
            id={`alert-roles-${kind}`}
            options={saved.roleChoices.map((role) => ({
              id: role.id,
              label: role.name,
              hint: 'Everyone in this role who can see the site.',
            }))}
            value={roleIds}
            onChange={setRoleIds}
            emptyLabel="Choose roles"
            emptyHelp="No role chosen yet"
            noun={{ one: 'role', many: 'roles' }}
            searchLabel="Find a role"
            noOptionsText="No roles can be chosen yet."
          />
        </div>
      )}

      {mode === 'selected' && (
        <MultiSelectDropdown
          id={`alert-people-${kind}`}
          options={options.map((person) => ({
            id: person.id,
            label: personLabel(person),
            hint: staleIds.has(person.id) ? 'No longer has access to this site' : undefined,
          }))}
          value={userIds}
          onChange={setUserIds}
          emptyLabel="Choose people"
          emptyHelp="Nobody chosen yet. Only people with access to this site are listed."
          noun={{ one: 'person', many: 'people' }}
          searchLabel="Find a person"
          noOptionsText="Nobody has access to this site yet. Ask an administrator to assign people to it."
        />
      )}

      <p className="text-sm text-text-muted">
        {reaches === null
          ? 'Save to see who this reaches.'
          : reaches.length === 0
            ? 'Nobody is assigned yet, so nobody would be emailed.'
            : `Will email: ${reaches.join(', ')}`}
      </p>
      <p className="text-xs text-text-muted">
        Only people with access to this site can be chosen. To email the customer's people as well,
        choose "Chosen people" and tick them, or choose "Everyone in the chosen roles" and tick the
        customer role.
      </p>

      {formError && (
        <p role="alert" className="text-sm text-danger-600">
          {formError}
        </p>
      )}

      <div>
        <Button size="sm" onClick={() => void save()} loading={mutation.isPending}>
          Save
        </Button>
      </div>
    </div>
  )
}

function sameIds(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id))
}

// One card per alert type, so each site and each alert type has its own
// recipients: low fuel and site down are independent.
export function AlertRecipientsCard({ siteId, kind }: AlertRecipientsCardProps) {
  const query = useAlertRecipients(siteId, kind)
  // The API names the Coloplus staff assigned to the site, so a supervisor can
  // pick people too. Anyone already chosen who has since left the site stays
  // listed so they can be removed.
  let options: AlertRecipientPerson[] = NO_PEOPLE
  const staleIds = new Set<string>()
  if (query.data) {
    const merged = new Map<string, AlertRecipientPerson>()
    const withAccess = new Set(query.data.candidates.map((person) => person.id))
    for (const person of [...query.data.candidates, ...query.data.resolved]) {
      merged.set(person.id, person)
      if (!withAccess.has(person.id)) staleIds.add(person.id)
    }
    options = [...merged.values()]
  }

  return (
    <section className="rounded-lg border border-border p-4">
      <h4 className="text-sm font-semibold text-text">
        {ALERT_KIND_TITLES[kind]}
        {query.data?.isDefault && (
          <span className="ml-2 text-xs font-normal text-text-muted">Default, not set yet</span>
        )}
      </h4>
      <div className="mt-3">
        {query.isLoading ? (
          <ul className="flex flex-col gap-2">
            <SkeletonListItems count={1} withBadge={false} />
          </ul>
        ) : query.isError || !query.data ? (
          <p className="text-sm text-text-muted">Could not load who gets this alert.</p>
        ) : (
          <RecipientsBody
            key={JSON.stringify(query.data)}
            siteId={siteId}
            kind={kind}
            saved={query.data}
            options={options}
            staleIds={staleIds}
          />
        )}
      </div>
    </section>
  )
}
