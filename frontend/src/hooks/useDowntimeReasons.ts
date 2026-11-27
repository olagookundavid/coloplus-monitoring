import { useQuery } from '@tanstack/react-query'

import { fetchDowntimeReasons } from '../services'

export const DOWNTIME_REASONS_QUERY_KEY = ['downtime-reasons']

// The list is maintained by administrators and supervisors, never hard-coded
// in the app; it changes rarely, so it is kept for a few minutes.
export function useDowntimeReasons(enabled = true) {
  return useQuery({
    queryKey: DOWNTIME_REASONS_QUERY_KEY,
    queryFn: fetchDowntimeReasons,
    enabled,
    staleTime: 5 * 60_000,
  })
}
