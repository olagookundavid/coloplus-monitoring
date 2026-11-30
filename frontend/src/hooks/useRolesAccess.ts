import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { useAuth } from '../contexts'
import { fetchRolesAccess, saveRoleAccess } from '../services'
import type { RoleAccessChange } from '../types'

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
