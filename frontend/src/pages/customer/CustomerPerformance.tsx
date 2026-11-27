import { useLocation } from 'react-router-dom'

import { TabbedPage } from '../../components/dashboard'
import { ROUTES } from '../../constants'
import { tabForPath } from '../../utils'
import { Incidents } from './Incidents'
import { Overview } from './Overview'
import { Reports } from './Reports'
import { Sites } from './Sites'

const OLD_PATHS = {
  [ROUTES.HOME]: 'overview',
  [ROUTES.CUSTOMER_SITES]: 'sites',
  [ROUTES.CUSTOMER_REPORTS]: 'reports',
  [ROUTES.CUSTOMER_INCIDENTS]: 'incidents',
}

// How the customer's sites have performed, on approved figures: the portfolio
// overview, the sites behind it, the reports and exports, and the register of
// incidents Coloplus has published.
export function CustomerPerformance() {
  const { pathname } = useLocation()
  return (
    <TabbedPage
      eyebrow="Approved figures"
      title="Performance"
      subtitle="How your sites have performed. Only approved days and published incidents appear here."
      ariaLabel="Performance"
      basePath={ROUTES.PERFORMANCE}
      forcedTab={tabForPath(pathname, OLD_PATHS)}
      tabs={[
        { value: 'overview', label: 'Overview', permission: 'sites.read', render: () => <Overview /> },
        {
          value: 'sites',
          label: 'Sites',
          permission: 'sites.read',
          followsUrl: true,
          render: () => <Sites />,
        },
        {
          value: 'reports',
          label: 'Reports and exports',
          permission: 'published.read',
          render: () => <Reports />,
        },
        {
          value: 'incidents',
          label: 'Incident register',
          permission: 'published.read',
          followsUrl: true,
          render: () => <Incidents />,
        },
      ]}
    />
  )
}
