import { usePermissions } from '../../hooks'
import { CustomerPerformance } from '../customer/CustomerPerformance'
import { StaffPerformance } from '../ops/Performance'

// Performance is one address for every role, so one route has to pick the right
// hub. published.read is the door key only the customer roles hold, the same
// check RegistryLayout makes for the shell around it.
export function Performance() {
  const { can } = usePermissions()
  return can('published.read') ? <CustomerPerformance /> : <StaffPerformance />
}
