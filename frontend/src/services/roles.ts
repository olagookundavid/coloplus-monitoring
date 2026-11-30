import { getApi } from './api'
import { mapAxiosError } from './auth'
import type { RoleAccessChange, RolesAccess } from '../types'

interface RolesDTO {
  roles: {
    id: string
    name: string
    mfa_required: boolean
    user_count: number
    permissions?: string[]
  }[]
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
      roles: data.roles.map((role) => ({
        id: role.id,
        name: role.name,
        mfaRequired: role.mfa_required,
        userCount: role.user_count,
        permissions: role.permissions ?? [],
      })),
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
