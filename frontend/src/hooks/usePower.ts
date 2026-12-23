import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { fetchPowerBreakdown, fetchPowerDay, fetchPowerRanges, savePowerRanges } from '../services'
import type { BreakdownEvery, PowerRangeInput } from '../types'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'

export const POWER_QUERY_KEY = ['site-power']

/** A site's five kW ranges. For staff who configure sites or record entries. */
export function usePowerRanges(siteId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...POWER_QUERY_KEY, 'ranges', siteId],
    queryFn: () => fetchPowerRanges(siteId as string),
    enabled: Boolean(siteId) && enabled,
  })
}

export function useSavePowerRangesMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ siteId, periods }: { siteId: string; periods: PowerRangeInput[] }) =>
      savePowerRanges(siteId, periods),
    onSuccess: (_saved, { siteId }) => {
      queryClient.invalidateQueries({ queryKey: [...POWER_QUERY_KEY, 'ranges', siteId] })
      // Whether a site may go live reads from these, and the board shows the latest reading.
      queryClient.invalidateQueries({ queryKey: REGISTRY_QUERY_KEY })
    },
  })
}

/** One local day (YYYY-MM-DD) of a site's readings with the day's totals. */
export function usePowerDay(siteId: string | undefined, date: string, enabled = true) {
  return useQuery({
    queryKey: [...POWER_QUERY_KEY, 'day', siteId, date],
    queryFn: () => fetchPowerDay(siteId as string, date),
    enabled: Boolean(siteId) && enabled,
  })
}

/** A site's power consumption report (from/to inclusive, YYYY-MM-DD local
    dates). Leave `every` undefined to let the server pick the finest
    grouping that fits the range. */
export function usePowerBreakdown(
  siteId: string | undefined,
  from: string,
  to: string,
  every: BreakdownEvery | undefined,
  enabled = true
) {
  return useQuery({
    queryKey: [...POWER_QUERY_KEY, 'breakdown', siteId, from, to, every],
    queryFn: () => fetchPowerBreakdown(siteId as string, from, to, every),
    enabled: Boolean(siteId) && Boolean(from) && Boolean(to) && enabled,
  })
}
