import { useMutation, useQueryClient } from '@tanstack/react-query'

import { rejectRegistryEvent } from '../services'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

export function useRejectRegistryEventMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => rejectRegistryEvent(id, reason),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: REGISTRY_QUERY_KEY })
    },
  })
}
