import { useLocation } from 'react-router-dom'

import { TabbedPage } from '../../components/dashboard'
import { ROUTES } from '../../constants'
import { useDisputeSummary, useTicketSummary } from '../../hooks'
import { tabForPath } from '../../utils'
import { Acceptance } from './Acceptance'
import { Disputes } from './Disputes'
import { SupportTickets } from './SupportTickets'

const OLD_PATHS = {
  [ROUTES.CUSTOMER_DISPUTES]: 'disputes',
  [ROUTES.CUSTOMER_TICKETS]: 'tickets',
  [ROUTES.CUSTOMER_ACCEPTANCE]: 'acceptance',
}

// What the customer has asked of Coloplus, in one place: disputes about a
// published figure, support tickets, and the acceptance of new sites. Each tab is
// the page it always was.
export function Requests() {
  const { pathname } = useLocation()
  const disputes = useDisputeSummary()
  const tickets = useTicketSummary()

  return (
    <TabbedPage
      eyebrow="Your requests"
      title="Requests"
      subtitle="What you have asked Coloplus about: disputes and questions raised from a day or an outage in the Uptime Registry, and site acceptance. Each keeps its own history."
      ariaLabel="Requests"
      basePath={ROUTES.CUSTOMER_REQUESTS}
      forcedTab={tabForPath(pathname, OLD_PATHS)}
      tabs={[
        {
          value: 'disputes',
          label: 'Disputes',
          count: disputes.data?.open,
          permission: 'disputes.read',
          render: () => <Disputes />,
        },
        {
          value: 'tickets',
          label: 'Tickets',
          count: tickets.data?.open,
          permission: ['tickets.read', 'tickets.raise'],
          followsUrl: true,
          render: () => <SupportTickets />,
        },
        {
          value: 'acceptance',
          label: 'Acceptance',
          permission: 'acceptance.read',
          render: () => <Acceptance />,
        },
      ]}
    />
  )
}
