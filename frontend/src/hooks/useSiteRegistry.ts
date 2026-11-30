import { useQuery } from '@tanstack/react-query'

import { fetchSiteRegistry } from '../services'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

export interface UseSiteRegistryOptions {
  /** Refetch every 30 seconds. On by default, for the live days; a range of
      finished days (Past reports) turns it off. */
  poll?: boolean
  enabled?: boolean
  /** Refetch this often, in milliseconds, when `poll` is off: a range that
      includes today, whose figures keep moving. */
  refreshMs?: number
}

export function useSiteRegistry(
  siteId: string | undefined,
  from: string,
  to: string,
  { poll = true, enabled = true, refreshMs }: UseSiteRegistryOptions = {}
) {
  return useQuery({
    queryKey: [...REGISTRY_QUERY_KEY, 'site', siteId, from, to],
    queryFn: () => fetchSiteRegistry(siteId as string, from, to),
    enabled: Boolean(siteId) && enabled,
    refetchInterval: poll ? 30_000 : (refreshMs ?? false),
    // Finished days do not change under the reader, so a range already loaded
    // is reused for a minute rather than asked for again.
    staleTime: poll ? 0 : 60_000,
  })
}
