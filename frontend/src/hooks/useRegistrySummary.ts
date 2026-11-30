import { keepPreviousData, useQuery } from '@tanstack/react-query'

import { fetchRegistrySummary } from '../services'
import type { RegistrySummaryFilter } from '../types'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

export interface UseRegistrySummaryOptions {
  enabled?: boolean
  /** How long a loaded answer is reused, in milliseconds. */
  staleTime?: number
}

// Finished days across all the person's sites. Never polls: closed days do not
// change under the reader.
export function useRegistrySummary(
  filter: RegistrySummaryFilter,
  { enabled = true, staleTime }: UseRegistrySummaryOptions = {}
) {
  return useQuery({
    queryKey: [...REGISTRY_QUERY_KEY, 'summary', filter],
    queryFn: () => fetchRegistrySummary(filter),
    placeholderData: keepPreviousData,
    enabled,
    staleTime,
  })
}
