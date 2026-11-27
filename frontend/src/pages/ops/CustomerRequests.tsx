import { useLocation } from 'react-router-dom'

import { TabbedPage } from '../../components/dashboard'
import { ROUTES } from '../../constants'
import { useDisputeSummary, useTicketSummary } from '../../hooks'
import { tabForPath } from '../../utils'
import { SupervisorDisputes } from './SupervisorDisputes'
import { SupervisorTickets } from './SupervisorTickets'

const OLD_PATHS = {
  [ROUTES.OPS_SUPERVISOR_DISPUTES]: 'disputes',
  [ROUTES.OPS_SUPERVISOR_TICKETS]: 'tickets',
}

// What the customer has raised with Coloplus: disputes and support tickets as two
// tabs. They stay two workflows with their own statuses, owners and permissions;
// only the navigation is shared.
export function CustomerRequests() {
  const { pathname } = useLocation()
  const disputes = useDisputeSummary()
  const tickets = useTicketSummary()

  // Open on the tab with more waiting for Coloplus: disputes it owes a move on,
  // tickets still open. A tie, or nothing loaded yet, opens Disputes.
  const owedDisputes = disputes.data?.withColoplus ?? 0
  const openTickets = tickets.data?.open ?? 0

  return (
    <TabbedPage
      eyebrow="Customer"
      title="Customer requests"
      subtitle="Disputes and support tickets the customer has raised against your sites."
      ariaLabel="Customer requests"
      basePath={ROUTES.OPS_CUSTOMER_REQUESTS}
      forcedTab={tabForPath(pathname, OLD_PATHS)}
      defaultTab={openTickets > owedDisputes ? 'tickets' : 'disputes'}
      tabs={[
        {
          value: 'disputes',
          label: 'Disputes',
          count: disputes.data?.open,
          permission: 'disputes.read',
          render: () => <SupervisorDisputes />,
        },
        {
          value: 'tickets',
          label: 'Tickets',
          count: tickets.data?.open,
          permission: 'tickets.read',
          render: () => <SupervisorTickets />,
        },
      ]}
    />
  )
}
