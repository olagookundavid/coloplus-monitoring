import { useMutation, useQueryClient } from '@tanstack/react-query'

import { voidFuelEntry } from '../services'
import { FUEL_QUERY_KEY } from './useFuelStatus'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

export interface VoidFuelInput {
  id: string
  reason: string
}

export function useVoidFuelMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, reason }: VoidFuelInput) => voidFuelEntry(id, reason),
    onSuccess: (entry) => {
      queryClient.invalidateQueries({ queryKey: [...FUEL_QUERY_KEY, entry.siteId] })
      // A voided entry no longer counts toward the board's estimate.
      queryClient.invalidateQueries({ queryKey: REGISTRY_QUERY_KEY })
    },
  })
}
