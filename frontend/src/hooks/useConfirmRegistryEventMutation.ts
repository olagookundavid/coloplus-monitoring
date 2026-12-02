import { useMutation, useQueryClient } from '@tanstack/react-query'

import { confirmRegistryEvent } from '../services'
import type { ConfirmRegistryEventInput } from '../types'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

export function useConfirmRegistryEventMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: ConfirmRegistryEventInput) => confirmRegistryEvent(input),
    // A success and a 409 (someone else cleared or confirmed it first) both leave
    // the board stale, so refresh either way.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: REGISTRY_QUERY_KEY })
    },
  })
}
