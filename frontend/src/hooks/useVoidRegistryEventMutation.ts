import { useMutation, useQueryClient } from '@tanstack/react-query'

import { voidRegistryEvent } from '../services'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

export function useVoidRegistryEventMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => voidRegistryEvent(id, reason),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: REGISTRY_QUERY_KEY })
    },
  })
}
