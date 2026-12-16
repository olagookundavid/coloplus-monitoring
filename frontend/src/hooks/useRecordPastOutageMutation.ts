import { useMutation, useQueryClient } from '@tanstack/react-query'

import { recordPastOutage } from '../services'
import type { RecordPastOutageInput } from '../types'
import { APPROVALS_QUERY_KEY } from './useApprovals'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

// A past outage changes the board, the site's record and summaries, and, when it
// is late, the approvals inbox; its incident shows in the incident lists.
export function useRecordPastOutageMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: RecordPastOutageInput) => recordPastOutage(input),
    onSettled: () => {
      for (const key of [
        REGISTRY_QUERY_KEY,
        APPROVALS_QUERY_KEY,
        ['pending-approvals'],
        ['reporter-incidents'],
        ['incident-outages'],
      ]) {
        queryClient.invalidateQueries({ queryKey: key })
      }
    },
  })
}
