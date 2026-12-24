import { useLocation } from 'react-router-dom'

import { TabbedPage } from '../../components/dashboard'
import { ROUTES } from '../../constants'
import { usePermissions } from '../../hooks'
import { tabForPath } from '../../utils'
import { Approvals } from './Approvals'
import { AuditorOverview } from './AuditorOverview'
import { CalculationRuns } from './CalculationRuns'
import { IssuedExports } from './IssuedExports'
import { Maintenance } from './Maintenance'
import { Overview } from './Overview'
import { ReportingCompliance } from './ReportingCompliance'
import { SupervisorIncidents } from './SupervisorIncidents'
import { SupervisorOverview } from './SupervisorOverview'
import { SupervisorSites } from './SupervisorSites'

// Old paths that are now a tab here. /maintenance is not listed on purpose: a
// field reporter reaches it by its own route without holding anything this hub
// asks for, so that route stays a page of its own and this hub only offers the tab.
const OLD_PATHS = {
  [ROUTES.OPS_OVERVIEW]: 'overview',
  [ROUTES.OPS_SUPERVISOR_OVERVIEW]: 'overview',
  [ROUTES.OPS_AUDITOR_OVERVIEW]: 'overview',
  [ROUTES.OPS_SUPERVISOR_SITES]: 'sites',
  [ROUTES.OPS_SUPERVISOR_INCIDENTS]: 'incidents',
  [ROUTES.OPS_ISSUED_EXPORTS]: 'exports',
  [ROUTES.OPS_CALCULATION_RUNS]: 'runs',
}

// The agreed figures and the records behind them, for the people who read them:
// each role's overview, the sites and incidents in a supervisor's scope, the
// reports an auditor reads, exports, stored calculation runs and planned
// maintenance. Each tab is the page it always was, shown only to people who
// hold what that page needs.
export function StaffPerformance() {
  const { pathname } = useLocation()
  const { can } = usePermissions()
  // An auditor reads the reports here; supervisors and administrators have the
  // Approvals inbox for them.
  const readsReportsHere = can('reports.read') && !can('reports.review') && !can('roles.manage')

  return (
    <TabbedPage
      eyebrow="Agreed figures"
      title="Performance"
      subtitle="Figures built from approved reports, the sites and incidents behind them, exports and stored calculation runs."
      ariaLabel="Performance"
      basePath={ROUTES.PERFORMANCE}
      forcedTab={tabForPath(pathname, OLD_PATHS)}
      tabs={[
        {
          value: 'overview',
          label: 'Overview',
          permission: ['roles.manage', 'reports.review', 'audit.read'],
          render: () =>
            can('roles.manage') ? (
              <Overview />
            ) : can('reports.review') ? (
              <SupervisorOverview />
            ) : (
              <AuditorOverview />
            ),
        },
        {
          value: 'sites',
          label: 'Sites',
          permission: 'reports.review',
          render: () => <SupervisorSites />,
        },
        {
          value: 'incidents',
          label: 'Incidents',
          permission: 'reports.review',
          render: () => <SupervisorIncidents />,
        },
        ...(readsReportsHere
          ? [{ value: 'reports', label: 'Reports', render: () => <Approvals /> }]
          : []),
        {
          value: 'exports',
          label: 'Exports',
          permission: 'exports.create',
          render: () => <IssuedExports />,
        },
        {
          value: 'runs',
          label: 'Calculation runs',
          permission: 'roles.manage',
          followsUrl: true,
          render: () => <CalculationRuns />,
        },
        {
          value: 'compliance',
          label: 'Reporting compliance',
          permission: 'registry.compliance',
          render: () => <ReportingCompliance />,
        },
        {
          value: 'maintenance',
          label: 'Maintenance',
          permission: 'maintenance.read',
          render: () => <Maintenance />,
        },
      ]}
    />
  )
}
