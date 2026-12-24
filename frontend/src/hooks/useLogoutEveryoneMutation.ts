import { useMutation } from '@tanstack/react-query'

import { logoutEveryone } from '../services'

export function useLogoutEveryoneMutation() {
  return useMutation({
    mutationFn: () => logoutEveryone(),
  })
}
