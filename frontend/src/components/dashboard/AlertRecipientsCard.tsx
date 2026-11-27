import { useState } from 'react'

import {
  useAlertRecipients,
  useManagedUsers,
  usePermissions,
  useUpdateAlertRecipientsMutation,
} from '../../hooks'
import { AuthApiError } from '../../services'
import {
  ALERT_KIND_LABELS,
  ALERT_MODE_LABELS,
  type AlertKind,
  type AlertRecipientMode,
  type AlertRecipientPerson,
  type AlertRecipients,
} from '../../types'
import { toast } from '../../utils'
import { SkeletonListItems } from '../skeletons'
import { Button, Checkbox, Select } from '../ui'

export interface AlertRecipientsCardProps {
  siteId: string
  kind: AlertKind
}

const MODES: AlertRecipientMode[] = ['supervisors', 'supervisors_and_reporters', 'selected']
const NO_PEOPLE: AlertRecipientPerson[] = []

interface BodyProps extends AlertRecipientsCardProps {
  saved: AlertRecipients
  options: AlertRecipientPerson[]
}

function RecipientsBody({ siteId, kind, saved, options }: BodyProps) {
  const mutation = useUpdateAlertRecipientsMutation()
  const [mode, setMode] = useState<AlertRecipientMode>(saved.mode)
  const [userIds, setUserIds] = useState<string[]>(saved.userIds)
  const [formError, setFormError] = useState<string | null>(null)

  function toggle(id: string, checked: boolean) {
    setUserIds((current) => (checked ? [...current, id] : current.filter((x) => x !== id)))
  }

  async function save() {
    setFormError(null)
    if (mode === 'selected' && userIds.length === 0) {
      setFormError('Choose at least one person, or pick one of the other options.')
      return
    }
    try {
      await mutation.mutateAsync({ siteId, kind, mode, userIds })
      toast.success(`${ALERT_KIND_LABELS[kind]} recipients saved.`)
    } catch (error) {
      setFormError(error instanceof AuthApiError ? error.message : 'Could not save this.')
    }
  }

  // What the saved setting reaches today, as the server worked it out; a
  // change that is not saved yet says so instead of guessing.
  const reaches =
    mode === saved.mode && (mode !== 'selected' || sameIds(userIds, saved.userIds))
      ? saved.resolved.map((person) => person.name)
      : mode === 'selected'
        ? options.filter((person) => userIds.includes(person.id)).map((person) => person.name)
        : null

  return (
    <div className="flex flex-col gap-3">
      <Select
        aria-label={`Who gets the ${ALERT_KIND_LABELS[kind].toLowerCase()} alert`}
        value={mode}
        onChange={(event) => setMode(event.target.value as AlertRecipientMode)}
      >
        {MODES.map((value) => (
          <option key={value} value={value}>
            {ALERT_MODE_LABELS[value]}
          </option>
        ))}
      </Select>

      {mode === 'selected' && (
        <div className="flex flex-col gap-1 rounded-lg border border-border p-2">
          {options.length === 0 ? (
            <p className="p-2 text-sm text-text-muted">
              No staff to choose from yet. Ask an administrator to assign people to this site.
            </p>
          ) : (
            options.map((person) => (
              <Checkbox
                key={person.id}
                label={person.name}
                checked={userIds.includes(person.id)}
                onChange={(event) => toggle(person.id, event.target.checked)}
              />
            ))
          )}
        </div>
      )}

      <p className="text-sm text-text-muted">
        {reaches === null
          ? 'Save to see who this reaches.'
          : reaches.length === 0
            ? 'Nobody is assigned yet, so nobody would be emailed.'
            : `Will email: ${reaches.join(', ')}`}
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
// recipients, exactly as asked: low fuel and site down are independent.
export function AlertRecipientsCard({ siteId, kind }: AlertRecipientsCardProps) {
  const permissions = usePermissions()
  const query = useAlertRecipients(siteId, kind)
  // The backend may name the staff the picker can offer. If it does not, an
  // administrator's own user list stands in; a supervisor can then only keep
  // or remove the people already chosen.
  const usersQuery = useManagedUsers(permissions.can('users.manage') && !query.data?.candidates)

  let options: AlertRecipientPerson[] = NO_PEOPLE
  if (query.data) {
    const fromUsers: AlertRecipientPerson[] = (usersQuery.data ?? [])
      .filter(
        (user) =>
          user.isActive &&
          (user.role === 'supervisor' || user.role === 'reporter') &&
          (user.siteIds ?? []).includes(siteId)
      )
      .map((user) => ({ id: user.id, name: user.name }))
    const merged = new Map<string, AlertRecipientPerson>()
    for (const person of [...(query.data.candidates ?? fromUsers), ...query.data.resolved]) {
      merged.set(person.id, person)
    }
    options = [...merged.values()]
  }

  return (
    <section className="rounded-lg border border-border p-4">
      <h4 className="text-sm font-semibold text-text">{ALERT_KIND_LABELS[kind]}</h4>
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
          />
        )}
      </div>
    </section>
  )
}
