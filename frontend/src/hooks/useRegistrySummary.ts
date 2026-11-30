import { keepPreviousData, useQuery } from '@tanstack/react-query'

import { fetchRegistrySummary } from '../services'
import type { RegistrySummaryFilter } from '../types'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

export interface UseRegistrySummaryOptions {
  enabled?: boolean
  /** How long a loaded answer is reused, in milliseconds. */
  staleTime?: number
  /** Refetch this often, in milliseconds: a range that includes today. */
  refreshMs?: number
}

// Days across all the person's sites. Closed days do not change under the
// reader, so it does not poll unless a range includes today (`refreshMs`).
export function useRegistrySummary(
  filter: RegistrySummaryFilter,
  { enabled = true, staleTime, refreshMs }: UseRegistrySummaryOptions = {}
) {
  return useQuery({
    queryKey: [...REGISTRY_QUERY_KEY, 'summary', filter],
    queryFn: () => fetchRegistrySummary(filter),
    placeholderData: keepPreviousData,
    enabled,
    staleTime,
    refetchInterval: refreshMs ?? false,
  })
}
