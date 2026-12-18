import { useQuery } from '@tanstack/react-query'

import { fetchMonthlyPerformancePreview } from '../services'
import type { MonthlyPerformanceParams } from '../services'

export const MONTHLY_PERFORMANCE_PREVIEW_QUERY_KEY = ['monthly-performance-preview']

export function useMonthlyPerformancePreview(params: MonthlyPerformanceParams, enabled: boolean) {
  return useQuery({
    queryKey: [...MONTHLY_PERFORMANCE_PREVIEW_QUERY_KEY, params],
    queryFn: () => fetchMonthlyPerformancePreview(params),
    enabled,
  })
}
