import { useQuery, useQueryClient } from '@tanstack/react-query'

import { fetchApprovals } from '../services'

export const APPROVALS_QUERY_KEY = ['approvals']

export function useApprovals(enabled = true) {
  return useQuery({
    queryKey: APPROVALS_QUERY_KEY,
    queryFn: fetchApprovals,
    enabled,
    refetchInterval: 60_000,
  })
}

// After any decision, whatever its kind: the inbox, and everything a decision
// can change on the registry, the reports and maintenance screens.
export function useRefreshApprovals() {
  const queryClient = useQueryClient()
  return () => {
    for (const key of [
      APPROVALS_QUERY_KEY,
      ['registry'],
      ['maintenance'],
      ['my-reports'],
      ['admin-reports'],
      ['pending-approvals'],
      ['reporter-incidents'],
      ['reporter-incident'],
    ]) {
      queryClient.invalidateQueries({ queryKey: key })
    }
  }
}
