import { useQuery } from '@tanstack/react-query'

import { fetchReports } from '../services'
import type { ReportSource, ReportStatus } from '../types'

export const ADMIN_REPORTS_QUERY_KEY = ['admin-reports']

export function useAdminReports(status: ReportStatus, source?: ReportSource) {
  return useQuery({
    queryKey: [...ADMIN_REPORTS_QUERY_KEY, status, source ?? 'any'],
    queryFn: () => fetchReports({ status, source, limit: 200 }),
  })
}
