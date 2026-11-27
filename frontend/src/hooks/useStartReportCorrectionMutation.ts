import { useMutation, useQueryClient } from '@tanstack/react-query'

import { startReportCorrection } from '../services'
import { MY_REPORTS_QUERY_KEY } from './useMyReports'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

// Opens a correction revision of an approved report (POST /daily-reports/:id
// /corrections). For a day that came from the registry the new revision is
// built from the registry as it stands now; the reporter then checks and
// submits it from Corrections, and a second person approves.
export function useStartReportCorrectionMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ reportId, reason }: { reportId: string; reason: string }) =>
      startReportCorrection(reportId, reason),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: MY_REPORTS_QUERY_KEY })
      queryClient.invalidateQueries({ queryKey: REGISTRY_QUERY_KEY })
    },
  })
}
