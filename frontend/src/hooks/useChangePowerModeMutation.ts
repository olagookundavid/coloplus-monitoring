import { useMutation, useQueryClient } from '@tanstack/react-query'

import { changePowerMode } from '../services'
import type { ChangePowerModeInput } from '../types'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

export function useChangePowerModeMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: ChangePowerModeInput) => changePowerMode(input),
    // A success and a 409 ("already on that mode") both leave the board stale.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: REGISTRY_QUERY_KEY })
    },
  })
}
