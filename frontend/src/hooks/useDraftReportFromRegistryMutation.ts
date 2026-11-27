import { useMutation, useQueryClient } from '@tanstack/react-query'

import { draftReportFromRegistry } from '../services'
import { DASHBOARD_OVERVIEW_QUERY_KEY } from './useDashboardOverview'
import { MY_REPORTS_QUERY_KEY } from './useMyReports'
import { MY_SITES_QUERY_KEY } from './useMySites'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

// Fills a day's report from the uptime registry (POST /sites/:id/daily-reports
// /from-registry): 201 for a new draft, 200 when the day already has one.
export function useDraftReportFromRegistryMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ siteId, date }: { siteId: string; date: string }) =>
      draftReportFromRegistry(siteId, date),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: DASHBOARD_OVERVIEW_QUERY_KEY })
      queryClient.invalidateQueries({ queryKey: MY_REPORTS_QUERY_KEY })
      queryClient.invalidateQueries({ queryKey: MY_SITES_QUERY_KEY })
      queryClient.invalidateQueries({ queryKey: REGISTRY_QUERY_KEY })
    },
  })
}
