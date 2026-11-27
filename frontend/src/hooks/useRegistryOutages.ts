import { useQuery } from '@tanstack/react-query'

import { fetchRegistryOutages } from '../services'
import type { RegistryOutageFilter } from '../types'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

export function useRegistryOutages(filter: RegistryOutageFilter, enabled = true) {
  return useQuery({
    queryKey: [...REGISTRY_QUERY_KEY, 'outages', filter],
    queryFn: () => fetchRegistryOutages(filter),
    enabled,
  })
}
