import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { fetchAlertRecipients, updateAlertRecipients } from '../services'
import type { AlertKind, AlertRecipientMode } from '../types'

export const ALERT_RECIPIENTS_QUERY_KEY = ['alert-recipients']

export function useAlertRecipients(siteId: string | undefined, kind: AlertKind, enabled = true) {
  return useQuery({
    queryKey: [...ALERT_RECIPIENTS_QUERY_KEY, siteId, kind],
    queryFn: () => fetchAlertRecipients(siteId as string, kind),
    enabled: Boolean(siteId) && enabled,
  })
}

export function useUpdateAlertRecipientsMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      siteId: string
      kind: AlertKind
      mode: AlertRecipientMode
      userIds: string[]
      roleIds: string[]
    }) =>
      updateAlertRecipients(input.siteId, input.kind, {
        mode: input.mode,
        userIds: input.userIds,
        roleIds: input.roleIds,
      }),
    onSuccess: (_saved, { siteId, kind }) => {
      queryClient.invalidateQueries({ queryKey: [...ALERT_RECIPIENTS_QUERY_KEY, siteId, kind] })
    },
  })
}
