import { useMutation, useQueryClient } from '@tanstack/react-query'

import { forgetRememberedDevice } from '../services'
import { REMEMBERED_DEVICES_QUERY_KEY } from './useRememberedDevices'

export function useForgetDeviceMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => forgetRememberedDevice(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: REMEMBERED_DEVICES_QUERY_KEY })
    },
  })
}
