import { useMemo, useState } from 'react'
import {
  ExclamationTriangleIcon,
  PencilSquareIcon,
  PlusIcon,
  ShieldCheckIcon,
  TrashIcon,
} from '@heroicons/react/24/outline'

import { DashboardPageHeader, RoleFormModal } from '../../components/dashboard'
import { SkeletonListItems } from '../../components/skeletons'
import {
  AlertBanner,
  Button,
  Checkbox,
  ConfirmDialog,
  ConfirmSummary,
  DataTable,
  StatusBadge,
  type Column,
} from '../../components/ui'
import {
  useDeleteRoleMutation,
  usePermissions,
  useRolesAccess,
  useSaveRolesAccessMutation,
} from '../../hooks'
import { AuthApiError } from '../../services'
import type { PermissionDefinition, RoleAccessChange, RoleAccessRow } from '../../types'
import { toast } from '../../utils'

const NO_ROLES: RoleAccessRow[] = []
const NO_PERMISSIONS: PermissionDefinition[] = []

// The administrator always keeps this one, so nobody can lock everyone out of
// the screen that gives access back.
const ADMIN_ROLE = 'admin'
const KEEP_FOR_ADMIN = 'roles.manage'

function permissionKey(roleId: string, permissionId: string): string {
  return `p:${roleId}:${permissionId}`
}

function mfaKey(roleId: string): string {
  return `m:${roleId}`
}

interface RoleDiff {
  role: RoleAccessRow
  added: PermissionDefinition[]
  removed: PermissionDefinition[]
  /** The new two-step setting when it was changed. */
  mfaRequired?: boolean
}

// Roles and access: what each role may see and do, chosen by an administrator.
// Changes are staged on screen and saved together after one confirmation.
export function RolesAccess() {
  const rolesQuery = useRolesAccess()
  const saveMutation = useSaveRolesAccessMutation()
  const deleteMutation = useDeleteRoleMutation()
  const { role: myRole } = usePermissions()
  const roles = rolesQuery.data?.roles ?? NO_ROLES
  const permissions = rolesQuery.data?.permissions ?? NO_PERMISSIONS

  // What the person has switched, by cell: only the cells that differ from what
  // the server holds are kept, so there is nothing to sync when it reloads.
  const [staged, setStaged] = useState<Record<string, boolean>>({})
  const [confirming, setConfirming] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  // The role dialogs: a new role, one being renamed, one being deleted.
  const [creating, setCreating] = useState(false)
  const [renaming, setRenaming] = useState<RoleAccessRow | null>(null)
  const [deleting, setDeleting] = useState<RoleAccessRow | null>(null)

  const permissionById = useMemo(
    () => new Map(permissions.map((permission) => [permission.id, permission])),
    [permissions]
  )

  function serverHolds(role: RoleAccessRow, permissionId: string): boolean {
    return role.permissions.includes(permissionId)
  }

  function holds(role: RoleAccessRow, permissionId: string): boolean {
    return staged[permissionKey(role.id, permissionId)] ?? serverHolds(role, permissionId)
  }

  function requiresMfa(role: RoleAccessRow): boolean {
    return staged[mfaKey(role.id)] ?? role.mfaRequired
  }

  function setCell(key: string, desired: boolean, server: boolean) {
    setStaged((current) => {
      const next = { ...current }
      if (desired === server) delete next[key]
      else next[key] = desired
      return next
    })
  }

  const diffs = useMemo<RoleDiff[]>(() => {
    const out: RoleDiff[] = []
    for (const role of roles) {
      const added: PermissionDefinition[] = []
      const removed: PermissionDefinition[] = []
      for (const permission of permissions) {
        const key = permissionKey(role.id, permission.id)
        if (!(key in staged)) continue
        if (staged[key]) added.push(permission)
        else removed.push(permission)
      }
      const mfaChanged = mfaKey(role.id) in staged
      if (added.length > 0 || removed.length > 0 || mfaChanged) {
        out.push({
          role,
          added,
          removed,
          mfaRequired: mfaChanged ? staged[mfaKey(role.id)] : undefined,
        })
      }
    }
    return out
  }, [roles, permissions, staged])

  const changeCount = diffs.reduce(
    (sum, diff) =>
      sum + diff.added.length + diff.removed.length + (diff.mfaRequired !== undefined ? 1 : 0),
    0
  )

  // Removing something from the role the signed-in person holds can take away
  // the screen they are on; say so before it is saved.
  const ownDiff = diffs.find((diff) => diff.role.id === myRole)
  const removesOwnAccess = Boolean(ownDiff && ownDiff.removed.length > 0)
  const removesOwnRolesScreen = Boolean(ownDiff?.removed.some((p) => p.id === KEEP_FOR_ADMIN))

  const groups = useMemo(() => {
    const order: string[] = []
    const byGroup = new Map<string, PermissionDefinition[]>()
    for (const permission of permissions) {
      if (!byGroup.has(permission.group)) {
        byGroup.set(permission.group, [])
        order.push(permission.group)
      }
      byGroup.get(permission.group)?.push(permission)
    }
    return order.map((name) => ({ name, rows: byGroup.get(name) ?? NO_PERMISSIONS }))
  }, [permissions])

  const columns = useMemo<Column<PermissionDefinition>[]>(
    () => [
      {
        header: 'What it allows',
        accessor: (permission) => permission.description,
        cell: (permission) => (
          <div className="min-w-56">
            <p className="text-sm font-medium text-text">{permission.description}</p>
            <p className="text-xs text-text-muted">{permission.id}</p>
          </div>
        ),
      },
      ...roles.map<Column<PermissionDefinition>>((role) => ({
        header: role.name,
        align: 'center',
        accessor: () => null,
        cell: (permission) => {
          const keptForAdmin = role.id === ADMIN_ROLE && permission.id === KEEP_FOR_ADMIN
          const disabled = permission.locked || keptForAdmin
          const hint = permission.locked
            ? 'Fixed by the system.'
            : keptForAdmin
              ? 'The administrator always keeps this, so nobody is locked out.'
              : undefined
          const checked = keptForAdmin ? true : holds(role, permission.id)
          return (
            <div title={hint}>
              <Checkbox
                className="justify-center"
                checked={checked}
                disabled={disabled}
                onChange={(event) =>
                  setCell(
                    permissionKey(role.id, permission.id),
                    event.target.checked,
                    serverHolds(role, permission.id)
                  )
                }
                label={
                  <span className="sr-only">
                    {role.name}: {permission.description}
                    {disabled && hint ? `. ${hint}` : ''}
                  </span>
                }
              />
            </div>
          )
        },
      })),
    ],
    // holds() and setCell() read `staged`, so the columns follow it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roles, staged]
  )

  function discard() {
    setStaged({})
    setSaveError(null)
  }

  async function save() {
    const changes: RoleAccessChange[] = diffs.map((diff) => {
      const change: RoleAccessChange = { roleId: diff.role.id }
      if (diff.added.length > 0 || diff.removed.length > 0) {
        const removed = new Set(diff.removed.map((p) => p.id))
        const next = new Set(diff.role.permissions)
        for (const id of removed) next.delete(id)
        for (const permission of diff.added) next.add(permission.id)
        change.permissions = [...next].sort()
      }
      if (diff.mfaRequired !== undefined) change.mfaRequired = diff.mfaRequired
      return change
    })
    setSaveError(null)
    try {
      await saveMutation.mutateAsync(changes)
      setStaged({})
      setConfirming(false)
      toast.success('Roles and access saved. They apply the next time someone loads a screen.')
    } catch (err) {
      setConfirming(false)
      setSaveError(
        err instanceof AuthApiError ? err.message : 'Could not save the changes. Try again.'
      )
    }
  }

  async function confirmDelete() {
    if (!deleting) return
    try {
      await deleteMutation.mutateAsync(deleting.id)
      toast.success(`${deleting.name} deleted.`)
      setDeleting(null)
    } catch (err) {
      setDeleting(null)
      toast.error(err instanceof AuthApiError ? err.message : 'Could not delete the role.')
    }
  }

  const saveBar = (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface-subtle p-3">
      <p className="text-sm text-text-muted">
        {changeCount === 0
          ? 'No changes yet. Switch a box to change what a role can do.'
          : `${changeCount} ${changeCount === 1 ? 'change' : 'changes'} waiting to be saved.`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" disabled={changeCount === 0} onClick={discard}>
          Discard changes
        </Button>
        <Button
          icon={ShieldCheckIcon}
          disabled={changeCount === 0}
          onClick={() => setConfirming(true)}
        >
          Save changes
        </Button>
      </div>
    </div>
  )

  return (
    <div className="flex flex-col gap-6">
      <DashboardPageHeader
        eyebrow="System"
        title="Roles and access"
        subtitle="Choose what each role can see and do. Changes apply the next time someone loads a screen."
        actions={
          <Button icon={PlusIcon} className="min-h-11" onClick={() => setCreating(true)}>
            New role
          </Button>
        }
      />

      {rolesQuery.isError && (
        <AlertBanner
          tone="warning"
          icon={ExclamationTriangleIcon}
          title="Could not load roles and access."
          description="Nothing was changed. Try refreshing the page."
          action={{ label: 'Try again', onClick: () => void rolesQuery.refetch() }}
        />
      )}

      {saveError && (
        <AlertBanner
          tone="warning"
          icon={ExclamationTriangleIcon}
          title="The changes were not all saved."
          description={saveError}
        />
      )}

      {rolesQuery.isLoading ? (
        <SkeletonListItems count={5} />
      ) : roles.length === 0 ? null : (
        <>
          <section className="flex flex-col gap-3" aria-label="Roles">
            <h3 className="text-base font-semibold text-text">Roles</h3>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {roles.map((role) => {
                const isAdmin = role.id === ADMIN_ROLE
                return (
                  <li key={role.id} className="rounded-lg border border-border bg-surface p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-medium text-text">{role.name}</p>
                      <StatusBadge
                        label={role.userCount === 1 ? '1 person' : `${role.userCount} people`}
                        tone="neutral"
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        icon={PencilSquareIcon}
                        className="min-h-11"
                        onClick={() => setRenaming(role)}
                      >
                        Rename
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        icon={TrashIcon}
                        className="min-h-11"
                        disabled={!role.deletable}
                        onClick={() => setDeleting(role)}
                      >
                        Delete
                      </Button>
                    </div>
                    {!role.deletable && role.whyNot && (
                      <p className="mt-1.5 text-xs text-text-muted">{role.whyNot}</p>
                    )}
                    <Checkbox
                      className="mt-2"
                      checked={isAdmin ? true : requiresMfa(role)}
                      disabled={isAdmin}
                      onChange={(event) =>
                        setCell(mfaKey(role.id), event.target.checked, role.mfaRequired)
                      }
                      label="Two-step sign-in required"
                      hint={
                        isAdmin
                          ? 'Always required for the administrator.'
                          : 'People in this role must set it up before they can use the app.'
                      }
                    />
                  </li>
                )
              })}
            </ul>
          </section>

          {saveBar}

          {groups.map((group) => (
            <section key={group.name} className="flex flex-col gap-2" aria-label={group.name}>
              <h3 className="text-base font-semibold text-text">{group.name}</h3>
              <DataTable
                data={group.rows}
                columns={columns}
                getRowId={(permission) => permission.id}
                searchable={false}
                paginated={false}
                compact
                emptyMessage="Nothing here."
              />
            </section>
          ))}

          {saveBar}
        </>
      )}

      <RoleFormModal open={creating} onClose={() => setCreating(false)} roles={roles} />
      <RoleFormModal
        open={renaming !== null}
        onClose={() => setRenaming(null)}
        role={renaming ?? undefined}
        roles={roles}
      />
      <ConfirmDialog
        open={deleting !== null}
        title="Delete this role?"
        description="Nobody holds it, so no one loses access. It cannot be brought back, but you can make the role again."
        body={
          deleting && (
            <ConfirmSummary
              title={deleting.name}
              meta={`${deleting.permissions.length} permissions`}
            />
          )
        }
        confirmLabel="Delete role"
        tone="danger"
        icon={TrashIcon}
        pending={deleteMutation.isPending}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
      <ConfirmDialog
        open={confirming}
        title="Save these changes?"
        description={
          removesOwnAccess
            ? 'You are removing access from your own role. You may lose screens you are on now.'
            : 'Each person gets the new access the next time they load a screen.'
        }
        body={
          <div className="flex flex-col gap-3">
            {removesOwnRolesScreen && (
              <AlertBanner
                tone="warning"
                icon={ExclamationTriangleIcon}
                title="You are removing this screen from your own role."
                description="You would not be able to open Roles and access again until another administrator gives it back."
              />
            )}
            {diffs.map((diff) => (
              <ConfirmSummary
                key={diff.role.id}
                title={diff.role.name}
                meta={diff.role.userCount === 1 ? '1 person' : `${diff.role.userCount} people`}
                rows={[
                  ...diff.added.map((permission) => ({
                    label: permission.description,
                    value: 'Allowed',
                  })),
                  ...diff.removed.map((permission) => ({
                    label: permissionById.get(permission.id)?.description ?? permission.id,
                    value: 'Not allowed',
                  })),
                  ...(diff.mfaRequired !== undefined
                    ? [
                        {
                          label: 'Two-step sign-in',
                          value: diff.mfaRequired ? 'Required' : 'Not required',
                        },
                      ]
                    : []),
                ]}
              />
            ))}
          </div>
        }
        confirmLabel="Save changes"
        tone={removesOwnRolesScreen ? 'danger' : 'warning'}
        icon={ShieldCheckIcon}
        pending={saveMutation.isPending}
        maxWidth="lg"
        onConfirm={() => void save()}
        onCancel={() => setConfirming(false)}
      />
    </div>
  )
}
