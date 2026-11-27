import { useQuery } from '@tanstack/react-query'

import { fetchRegistryBoard } from '../services'

export const REGISTRY_QUERY_KEY = ['registry']
export const REGISTRY_BOARD_QUERY_KEY = [...REGISTRY_QUERY_KEY, 'board']

// The board is a live view: it refreshes on its own every 30 seconds and is
// refetched straight after any change a person makes (every registry
// mutation invalidates REGISTRY_QUERY_KEY).
export function useRegistryBoard(region?: string) {
  return useQuery({
    queryKey: [...REGISTRY_BOARD_QUERY_KEY, region ?? ''],
    queryFn: () => fetchRegistryBoard(region),
    refetchInterval: 30_000,
  })
}
