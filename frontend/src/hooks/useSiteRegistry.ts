import { useQuery } from '@tanstack/react-query'

import { fetchSiteRegistry } from '../services'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

export function useSiteRegistry(siteId: string | undefined, from: string, to: string) {
  return useQuery({
    queryKey: [...REGISTRY_QUERY_KEY, 'site', siteId, from, to],
    queryFn: () => fetchSiteRegistry(siteId as string, from, to),
    enabled: Boolean(siteId),
    refetchInterval: 30_000,
  })
}
