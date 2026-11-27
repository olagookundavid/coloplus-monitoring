import { usePermissions } from '../../hooks'
import { CustomerLayout } from '../customer/CustomerLayout'
import { OpsLayout } from '../ops/OpsLayout'

// The Uptime Registry is one page for every role, so one route has to pick the
// right shell. published.read is the door key only the customer roles hold
// (the same key App.tsx uses to reach the customer portal), so the choice is a
// permission check, never a role name. Both layouts render an <Outlet />.
export function RegistryLayout() {
  const { can } = usePermissions()
  return can('published.read') ? <CustomerLayout /> : <OpsLayout />
}
