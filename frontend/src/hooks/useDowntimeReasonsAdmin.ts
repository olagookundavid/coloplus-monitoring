import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { createDowntimeReason, fetchAllDowntimeReasons, updateDowntimeReason } from '../services'
import { DOWNTIME_REASONS_QUERY_KEY } from './useDowntimeReasons'

const ALL_REASONS_QUERY_KEY = ['downtime-reasons', 'all']

export function useAllDowntimeReasons(enabled = true) {
  return useQuery({ queryKey: ALL_REASONS_QUERY_KEY, queryFn: fetchAllDowntimeReasons, enabled })
}

// Adding or changing a reason also refreshes the short list the Mark DOWN form uses.
function useRefreshReasons() {
  const queryClient = useQueryClient()
  return () => {
    queryClient.invalidateQueries({ queryKey: ALL_REASONS_QUERY_KEY })
    queryClient.invalidateQueries({ queryKey: DOWNTIME_REASONS_QUERY_KEY })
  }
}

export function useCreateDowntimeReasonMutation() {
  const refresh = useRefreshReasons()
  return useMutation({ mutationFn: createDowntimeReason, onSuccess: refresh })
}

export function useUpdateDowntimeReasonMutation() {
  const refresh = useRefreshReasons()
  return useMutation({ mutationFn: updateDowntimeReason, onSuccess: refresh })
}
