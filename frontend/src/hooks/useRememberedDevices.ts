import { useQuery } from '@tanstack/react-query'

import { AuthApiError, fetchRememberedDevices } from '../services'

export const REMEMBERED_DEVICES_QUERY_KEY = ['remembered-devices']

// Keyed by the person too, so a browser shared by two accounts never shows
// one person's devices to the other from the cache.
export function useRememberedDevices(userId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...REMEMBERED_DEVICES_QUERY_KEY, userId],
    queryFn: fetchRememberedDevices,
    enabled: enabled && Boolean(userId),
    // A 403 means two-step still has to be set up: asking again won't change it.
    retry: (failureCount, error) =>
      !(error instanceof AuthApiError && error.status === 403) && failureCount < 2,
  })
}
