import { useQuery } from '@tanstack/react-query'

import { fetchWeeklyExceptionsPreview } from '../services'
import type { WeeklyExceptionsParams } from '../services'

export const WEEKLY_EXCEPTIONS_PREVIEW_QUERY_KEY = ['weekly-exceptions-preview']

export function useWeeklyExceptionsPreview(params: WeeklyExceptionsParams, enabled: boolean) {
  return useQuery({
    queryKey: [...WEEKLY_EXCEPTIONS_PREVIEW_QUERY_KEY, params],
    queryFn: () => fetchWeeklyExceptionsPreview(params),
    enabled,
  })
}
