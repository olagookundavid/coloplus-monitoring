import { useMutation, useQueryClient } from '@tanstack/react-query'

import { approveRegistryEvent } from '../services'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

export function useApproveRegistryEventMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => approveRegistryEvent(id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: REGISTRY_QUERY_KEY })
    },
  })
}
