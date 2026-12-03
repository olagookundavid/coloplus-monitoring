import type { ManagedUser, StaffRole } from '../types'
import { getApi } from './api'
import { mapAxiosError } from './auth'

interface UserDTO {
  id: string
  email: string
  full_name: string
  role: string
  role_name?: string
  is_active: boolean
  mfa_enabled: boolean
  invited: boolean
  last_login_at?: string
}

interface UserDetailDTO extends UserDTO {
  site_ids: string[]
  sites?: { id: string; name: string }[]
}

function mapManagedUserDetail(dto: UserDetailDTO): ManagedUser {
  return {
    id: dto.id,
    email: dto.email,
    name: dto.full_name,
    role: dto.role,
    roleName: dto.role_name,
    isActive: dto.is_active,
    invited: dto.invited,
    mfaEnabled: dto.mfa_enabled,
    lastLoginAt: dto.last_login_at,
    siteIds: dto.site_ids,
    sites: dto.sites,
  }
}

export async function fetchUsers(): Promise<ManagedUser[]> {
  try {
    const { data } = await getApi().get<{ users: UserDetailDTO[] }>('/users')
    return data.users.map(mapManagedUserDetail)
  } catch (error) {
    throw mapAxiosError(error, 'Could not load users.')
  }
}

export interface CreateUserRequest {
  email: string
  name: string
  role: StaffRole
  // Sites the person can see from their first sign-in. Leave out for none
  // (administrators take none: they see every site).
  siteIds?: string[]
}

// No password: leaving it out is what triggers the real invite-email flow.
// The backend accepts the person's sites in the same request.
export async function createUser(request: CreateUserRequest): Promise<ManagedUser> {
  try {
    const { data } = await getApi().post<UserDetailDTO>('/users', {
      email: request.email,
      full_name: request.name,
      role: request.role,
      site_ids: request.siteIds ?? [],
    })
    return mapManagedUserDetail(data)
  } catch (error) {
    throw mapAxiosError(error, 'Could not invite that user.')
  }
}

// PATCH /users/:id replaces the whole site_ids list for that user -- there
// is no granular "assign this one site" call.
export async function updateUserSites(id: string, siteIds: string[]): Promise<ManagedUser> {
  try {
    const { data } = await getApi().patch<UserDetailDTO>(`/users/${id}`, { site_ids: siteIds })
    return mapManagedUserDetail(data)
  } catch (error) {
    throw mapAxiosError(error, 'Could not update that assignment.')
  }
}

export interface UpdateUserPatch {
  role?: StaffRole
  isActive?: boolean
  siteIds?: string[]
}

// Only the fields present are sent, matching the backend's "only the
// fields present are changed" PATCH semantics.
export async function updateUser(id: string, patch: UpdateUserPatch): Promise<ManagedUser> {
  try {
    const { data } = await getApi().patch<UserDetailDTO>(`/users/${id}`, {
      role: patch.role,
      is_active: patch.isActive,
      site_ids: patch.siteIds,
    })
    return mapManagedUserDetail(data)
  } catch (error) {
    throw mapAxiosError(error, 'Could not update that account.')
  }
}

export async function resetUserMfa(id: string): Promise<void> {
  try {
    await getApi().post(`/users/${id}/reset-mfa`, {})
  } catch (error) {
    throw mapAxiosError(error, "Could not reset that person's two-step verification.")
  }
}

export async function resendInvite(id: string): Promise<void> {
  try {
    await getApi().post(`/users/${id}/invite`, {})
  } catch (error) {
    throw mapAxiosError(error, 'Could not resend that invitation.')
  }
}
