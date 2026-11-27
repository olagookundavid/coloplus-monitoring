import { useMutation, useQueryClient } from '@tanstack/react-query'

import { updateIncident } from '../services'
import type { UpdateIncidentInput } from '../services'
import { REPORTER_INCIDENT_QUERY_KEY } from './useReporterIncidentDetail'
import { REPORTER_INCIDENTS_QUERY_KEY } from './useReporterIncidents'

// A note, a customer update or the plan for one incident.
export function useUpdateIncidentMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateIncidentInput }) =>
      updateIncident(id, input),
    onSuccess: (_result, { id }) => {
      queryClient.invalidateQueries({ queryKey: REPORTER_INCIDENTS_QUERY_KEY })
      queryClient.invalidateQueries({ queryKey: [...REPORTER_INCIDENT_QUERY_KEY, id] })
    },
  })
}
