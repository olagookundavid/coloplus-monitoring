import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { fetchCompliance, fetchSiteCheckins, recordCheckin, voidCheckin } from '../services'
import type { RecordCheckinInput } from '../types'
import { APPROVALS_QUERY_KEY } from './useApprovals'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

// Check-ins and compliance (DECISIONS 106) live under the registry key, so
// every registry change refreshes them and they refresh the board.
const CHECKINS_QUERY_KEY = [...REGISTRY_QUERY_KEY, 'check-ins']

export function useSiteCheckins(
  siteId: string | undefined,
  from?: string,
  to?: string,
  enabled = true
) {
  return useQuery({
    queryKey: [...CHECKINS_QUERY_KEY, siteId, from, to],
    queryFn: () => fetchSiteCheckins(siteId as string, from, to),
    enabled: Boolean(siteId) && enabled,
    // The customer and anyone else refused gets 403: not worth retrying.
    retry: false,
  })
}

export function useCompliance(
  params: { from: string; to: string; region?: string; siteId?: string },
  enabled = true
) {
  return useQuery({
    queryKey: [...REGISTRY_QUERY_KEY, 'compliance', params],
    queryFn: () => fetchCompliance(params),
    enabled,
    retry: false,
  })
}

function useRegistryInvalidation() {
  const queryClient = useQueryClient()
  return () => {
    for (const key of [
      REGISTRY_QUERY_KEY,
      APPROVALS_QUERY_KEY,
      ['pending-approvals'],
      ['reporter-incidents'],
    ]) {
      queryClient.invalidateQueries({ queryKey: key })
    }
  }
}

export function useRecordCheckinMutation() {
  const invalidate = useRegistryInvalidation()
  return useMutation({
    mutationFn: (input: RecordCheckinInput) => recordCheckin(input),
    onSettled: invalidate,
  })
}

export function useVoidCheckinMutation() {
  const invalidate = useRegistryInvalidation()
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => voidCheckin(id, reason),
    onSettled: invalidate,
  })
}
