import { useQuery } from '@tanstack/react-query'

import { fetchOperationsHealthPreview } from '../services'
import type { OperationsHealthParams } from '../services'

export const OPERATIONS_HEALTH_PREVIEW_QUERY_KEY = ['operations-health-preview']

export function useOperationsHealthPreview(params: OperationsHealthParams, enabled: boolean) {
  return useQuery({
    queryKey: [...OPERATIONS_HEALTH_PREVIEW_QUERY_KEY, params],
    queryFn: () => fetchOperationsHealthPreview(params),
    enabled,
  })
}
