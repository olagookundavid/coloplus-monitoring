import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { fetchSiteOperations, updateSiteOperations } from '../services'
import type { SiteOperations } from '../types'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

export const SITE_OPERATIONS_QUERY_KEY = ['site-operations']

export function useSiteOperations(siteId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...SITE_OPERATIONS_QUERY_KEY, siteId],
    queryFn: () => fetchSiteOperations(siteId as string),
    enabled: Boolean(siteId) && enabled,
  })
}

export function useUpdateSiteOperationsMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ siteId, values }: { siteId: string; values: SiteOperations }) =>
      updateSiteOperations(siteId, values),
    onSuccess: (_saved, { siteId }) => {
      queryClient.invalidateQueries({ queryKey: [...SITE_OPERATIONS_QUERY_KEY, siteId] })
      // The fuel estimate, threshold and voltage range show on the board.
      queryClient.invalidateQueries({ queryKey: REGISTRY_QUERY_KEY })
    },
  })
}
