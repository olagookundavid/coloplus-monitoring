import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { fetchFuelSettings, saveFuelSettings } from '../services'
import type { FuelSettings } from '../types'
import { FUEL_QUERY_KEY } from './useFuelStatus'
import { REGISTRY_QUERY_KEY } from './useRegistryBoard'
import { SITE_OPERATIONS_QUERY_KEY } from './useSiteOperations'

export const FUEL_SETTINGS_QUERY_KEY = ['fuel-settings']

/** Only for someone who may set them (fuel.configure or sites.configure); the
    server answers anyone else 403, so pass enabled=false for them. */
export function useFuelSettings(siteId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...FUEL_SETTINGS_QUERY_KEY, siteId],
    queryFn: () => fetchFuelSettings(siteId as string),
    enabled: Boolean(siteId) && enabled,
  })
}

export function useSaveFuelSettingsMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ siteId, settings }: { siteId: string; settings: FuelSettings }) =>
      saveFuelSettings(siteId, settings),
    onSuccess: (_saved, { siteId }) => {
      queryClient.invalidateQueries({ queryKey: [...FUEL_SETTINGS_QUERY_KEY, siteId] })
      // The same three values show on the operating-values form, the fuel
      // record (rate, tank) and the board (estimate, threshold, low flag).
      queryClient.invalidateQueries({ queryKey: [...SITE_OPERATIONS_QUERY_KEY, siteId] })
      queryClient.invalidateQueries({ queryKey: [...FUEL_QUERY_KEY, siteId] })
      queryClient.invalidateQueries({ queryKey: REGISTRY_QUERY_KEY })
    },
  })
}
