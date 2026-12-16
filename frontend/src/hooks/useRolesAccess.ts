import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'

import { useAuth } from '../contexts'
import { createRole, deleteRole, fetchRolesAccess, renameRole, saveRoleAccess } from '../services'
import type { NewRole, RoleAccessChange } from '../types'
import { MANAGED_USERS_QUERY_KEY } from './useManagedUsers'
import { usePermissions } from './usePermissions'

export const ROLES_ACCESS_QUERY_KEY = ['roles-access']

export function useRolesAccess(enabled = true) {
  return useQuery({ queryKey: ROLES_ACCESS_QUERY_KEY, queryFn: fetchRolesAccess, enabled })
}

// Saves the staged changes one role at a time. A role that fails stops the rest
// and the error names it, so nothing is half-hidden; roles already saved stay
// saved and the page reloads to show what is true. When the signed-in person's
// own role was changed, their permissions are read again at once.
export function useSaveRolesAccessMutation() {
  const queryClient = useQueryClient()
  const { refreshSession, user } = useAuth()
  return useMutation({
    mutationFn: async (changes: RoleAccessChange[]) => {
      for (const change of changes) {
        await saveRoleAccess(change)
      }
      return changes
    },
    onSettled: async (changes) => {
      await queryClient.invalidateQueries({ queryKey: ROLES_ACCESS_QUERY_KEY })
      if (changes?.some((change) => change.roleId === user?.role)) {
        await refreshSession()
      }
    },
  })
}

// Adding, renaming or deleting a role changes the lists and names other screens
// show (users, who is emailed), so those are read again.
function useRoleListMutation<TVariables>(mutationFn: (variables: TVariables) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ROLES_ACCESS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: MANAGED_USERS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ['alert-recipients'] }),
      ])
    },
  })
}

export function useCreateRoleMutation() {
  return useRoleListMutation((role: NewRole) => createRole(role))
}

export function useRenameRoleMutation() {
  return useRoleListMutation(({ roleId, name }: { roleId: string; name: string }) =>
    renameRole(roleId, name)
  )
}

export function useDeleteRoleMutation() {
  return useRoleListMutation((roleId: string) => deleteRole(roleId))
}

/** A role as a screen with a role dropdown needs it. */
export interface RoleChoice {
  id: string
  name: string
  /** The role reaches every site, so nobody in it is assigned sites. */
  allSites: boolean
  /** The role is the customer's: it holds the customer-view marker. */
  customerView: boolean
}

// The roles to choose from on the Users screens, read from GET /roles. The
// administrator (roles.manage) gets every role; a person who only manages people
// (users.manage, the NOC Manager) gets just the roles they may hand out, so a
// person whose role is missing from the list is one they may not change. Anyone
// else gets an empty list and the screens fall back to the id.
export function useRoleChoices() {
  const { can } = usePermissions()
  const query = useRolesAccess(can(['roles.manage', 'users.manage']))
  const choices = useMemo<RoleChoice[]>(
    () =>
      (query.data?.roles ?? []).map((role) => ({
        id: role.id,
        name: role.name,
        allSites: role.permissions.includes('sites.all'),
        customerView: role.permissions.includes('published.read'),
      })),
    [query.data]
  )
  return { choices, isLoading: query.isLoading }
}
