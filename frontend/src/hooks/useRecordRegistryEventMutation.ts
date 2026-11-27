import { useMutation, useQueryClient } from '@tanstack/react-query'

import { recordRegistryEvent } from '../services'
import type { RecordRegistryEventInput } from '../types'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

export function useRecordRegistryEventMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: RecordRegistryEventInput) => recordRegistryEvent(input),
    // Success or a 409 ("someone else got there first") both leave the board
    // stale, so refresh either way.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: REGISTRY_QUERY_KEY })
    },
  })
}
