import { getApi } from './api'
import { mapAxiosError } from './auth'
import type { NewRole, RoleAccessChange, RoleAccessRow, RolesAccess } from '../types'

interface RoleDTO {
  id: string
  name: string
  mfa_required: boolean
  user_count: number
  permissions?: string[]
  builtin?: boolean
  deletable?: boolean
  why_not?: string
}

function mapRole(role: RoleDTO): RoleAccessRow {
  return {
    id: role.id,
    name: role.name,
    mfaRequired: role.mfa_required,
    userCount: role.user_count,
    permissions: role.permissions ?? [],
    builtin: role.builtin ?? false,
    deletable: role.deletable ?? false,
    whyNot: role.why_not,
  }
}

interface RolesDTO {
  roles: RoleDTO[]
  permissions: {
    id: string
    description: string
    group: string
    locked?: boolean
  }[]
}

// Every role with what it holds, and every permission there is.
export async function fetchRolesAccess(): Promise<RolesAccess> {
  try {
    const { data } = await getApi().get<RolesDTO>('/roles')
    return {
      roles: data.roles.map(mapRole),
      permissions: data.permissions.map((permission) => ({
        id: permission.id,
        description: permission.description,
        group: permission.group,
        locked: permission.locked ?? false,
      })),
    }
  } catch (error) {
    throw mapAxiosError(error, 'Could not load roles and access.')
  }
}

// Saves one role's changes: its permission list, then its two-step setting.
// Request bodies are strict (decision 075): only declared fields are sent.
export async function saveRoleAccess(change: RoleAccessChange): Promise<void> {
  try {
    if (change.permissions) {
      await getApi().put(`/roles/${change.roleId}/permissions`, {
        permissions: change.permissions,
      })
    }
    if (change.mfaRequired !== undefined) {
      await getApi().put(`/roles/${change.roleId}/mfa`, { required: change.mfaRequired })
    }
  } catch (error) {
    throw mapAxiosError(error, 'Could not save the changes to this role.')
  }
}

// Adds a role; the id is made by the server from the name. `copyFrom` starts it
// with another role's permissions (the locked ones are never copied).
export async function createRole(role: NewRole): Promise<RoleAccessRow> {
  try {
    const { data } = await getApi().post<RoleDTO>('/roles', {
      name: role.name,
      copy_from: role.copyFrom || undefined,
    })
    return mapRole(data)
  } catch (error) {
    throw mapAxiosError(error, 'Could not create the role.')
  }
}

export async function renameRole(roleId: string, name: string): Promise<RoleAccessRow> {
  try {
    const { data } = await getApi().patch<RoleDTO>(`/roles/${roleId}`, { name })
    return mapRole(data)
  } catch (error) {
    throw mapAxiosError(error, 'Could not rename the role.')
  }
}

export async function deleteRole(roleId: string): Promise<void> {
  try {
    await getApi().delete(`/roles/${roleId}`)
  } catch (error) {
    throw mapAxiosError(error, 'Could not delete the role.')
  }
}
