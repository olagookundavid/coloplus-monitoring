import { Outlet } from 'react-router-dom'

import { buildOpsNavGroups, DashboardShell } from '../../components/dashboard'
import { useAuth } from '../../contexts'
import { useMyReports, usePermissions } from '../../hooks'
import { roleLabel } from '../../utils'

export function OpsLayout() {
  // The portal is named by the role the person holds ("NOC Manager portal"), as
  // the administrator named it; whoever manages roles (the administrator) sees "Admin portal". Roles
  // are data (DECISIONS 091), so no role is spelled in this file.
  const { can } = usePermissions()
  const { user } = useAuth()
  const portalLabel = can('roles.manage')
    ? 'Admin portal'
    : user
      ? `${roleLabel(user.role, user.roleName)} portal`
      : 'Portal'

  // Only field reporters see the Corrections badge; fetching their own
  // rejected-report count for anyone else would be a wasted, permission-
  // denied request.
  const isReporter = can('reports.create')
  const correctionsQuery = useMyReports({ status: 'rejected', limit: 1, enabled: isReporter })
  const correctionsBadge = isReporter ? (correctionsQuery.data?.total ?? 0) : 0

  return (
    <DashboardShell nav={buildOpsNavGroups(correctionsBadge)} portalLabel={portalLabel}>
      <Outlet />
    </DashboardShell>
  )
}
