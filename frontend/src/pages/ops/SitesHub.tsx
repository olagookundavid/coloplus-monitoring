import { useLocation } from 'react-router-dom'

import { TabbedPage } from '../../components/dashboard'
import { ROUTES } from '../../constants'
import { tabForPath } from '../../utils'
import { SiteAssignments } from './SiteAssignments'
import { Sites } from './Sites'

const OLD_PATHS = { [ROUTES.OPS_SITE_ASSIGNMENTS]: 'assignments' }

// The site master record and who covers each site. An auditor reads the
// directory only; assignments are for the people who manage users.
export function SitesHub() {
  const { pathname } = useLocation()
  return (
    <TabbedPage
      eyebrow="Site management"
      title="Sites"
      subtitle="The site records, and which field officers and supervisors cover each one."
      ariaLabel="Sites"
      basePath={ROUTES.OPS_SITES}
      forcedTab={tabForPath(pathname, OLD_PATHS)}
      tabs={[
        { value: 'directory', label: 'Directory', permission: 'sites.read', render: () => <Sites /> },
        {
          value: 'assignments',
          label: 'Assignments',
          permission: 'users.manage',
          render: () => <SiteAssignments />,
        },
      ]}
    />
  )
}
