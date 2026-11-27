import axios, { type AxiosInstance } from 'axios'

import { env } from '../config'

/**
 * The one axios instance for the whole app (architecture standard §4).
 *
 * Built lazily, on first use, not at module load: this module is reached
 * through the services/ barrel from code that's in the eager bundle
 * (Login.tsx -> useLoginMutation.ts -> '../services'), so constructing the
 * client at the top level would require VITE_API_BASE_URL in every
 * environment just to import this file — even one where nothing has
 * called the real backend yet.
 */
let instance: AxiosInstance | null = null

// Set by AuthContext so a 401 arising mid-session (anywhere other than the
// /auth/* endpoints, which already handle their own 401s) can flip the app
// to "unauthenticated" and let RequireAuth's existing redirect take over —
// see frontend/CLAUDE.md §15.
let sessionExpiredHandler: (() => void) | null = null

export function setSessionExpiredHandler(handler: (() => void) | null): void {
  sessionExpiredHandler = handler
}

export function getApi(): AxiosInstance {
  if (!instance) {
    instance = axios.create({ baseURL: env.apiBaseUrl, withCredentials: true })
    instance.interceptors.response.use(
      (response) => response,
      (error: unknown) => {
        if (
          axios.isAxiosError(error) &&
          error.response?.status === 401 &&
          !error.config?.url?.startsWith('/auth/')
        ) {
          sessionExpiredHandler?.()
        }
        return Promise.reject(error)
      }
    )
  }
  return instance
}
