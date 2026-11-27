import { useQuery } from '@tanstack/react-query'

import { fetchReports } from '../services'
import { MY_REPORTS_QUERY_KEY } from './useMyReports'

// Every report on the person's sites for one reporting day (yyyy-mm-dd), any
// status. Backs the "yesterday" view of Daily reports and the registry's
// "ready to check" banner. Under the my-reports key, so saving, submitting and
// filling a report from the registry refresh it with everything else.
export function useReportsOnDate(date: string, enabled = true) {
  return useQuery({
    queryKey: [...MY_REPORTS_QUERY_KEY, 'on-date', date],
    queryFn: () => fetchReports({ from: date, to: date, limit: 200 }),
    enabled,
  })
}
