import { useLocation } from 'react-router-dom'

import { TabbedPage } from '../../components/dashboard'
import { ROUTES } from '../../constants'
import { tabForPath } from '../../utils'
import { DowntimeReasons } from './DowntimeReasons'
import { EmailLog } from './EmailLog'
import { Periods } from './Periods'
import { Settings } from './Settings'

const OLD_PATHS = {
  [ROUTES.OPS_EMAIL_LOG]: 'email',
  [ROUTES.OPS_PERIODS]: 'months',
}

// The administrator's housekeeping in one place: the system rules, the email
// log, closing reporting months and the list of downtime reasons.
export function SettingsHub() {
  const { pathname } = useLocation()
  return (
    <TabbedPage
      eyebrow="System"
      title="Settings"
      subtitle="System rules, the email log, closed months and the faults a site can be marked down for."
      ariaLabel="Settings"
      basePath={ROUTES.OPS_SETTINGS}
      forcedTab={tabForPath(pathname, OLD_PATHS)}
      tabs={[
        { value: 'rules', label: 'Rules', permission: 'users.manage', render: () => <Settings /> },
        {
          value: 'reasons',
          label: 'Downtime reasons',
          permission: 'users.manage',
          render: () => <DowntimeReasons />,
        },
        {
          value: 'months',
          label: 'Closed months',
          permission: 'periods.manage',
          render: () => <Periods />,
        },
        {
          value: 'email',
          label: 'Email log',
          permission: 'notifications.read',
          render: () => <EmailLog />,
        },
      ]}
    />
  )
}
