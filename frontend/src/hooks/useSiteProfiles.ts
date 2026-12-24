import { useQuery } from '@tanstack/react-query'

import { fetchSiteProfile, fetchSiteProfiles } from '../services'

export const SITE_PROFILES_QUERY_KEY = ['site-profiles']

export function useSiteProfiles() {
  return useQuery({
    queryKey: SITE_PROFILES_QUERY_KEY,
    queryFn: fetchSiteProfiles,
  })
}

/** One site's full record; the site edit form invalidates the same key. */
export function useSiteProfile(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...SITE_PROFILES_QUERY_KEY, id],
    queryFn: () => fetchSiteProfile(id as string),
    enabled: Boolean(id) && enabled,
  })
}
