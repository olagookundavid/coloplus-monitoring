import { ChartBarIcon, ChatBubbleLeftRightIcon, SignalIcon } from '@heroicons/react/24/outline'

import { ROUTES } from '../../constants'
import type { NavGroup } from './navTypes'

// Permission strings are the real backend constants (from `permissions[]` on
// GET /auth/me) -- usePermissions().can() checks against that real array.
// There is one customer role (DECISIONS 080), so every customer sees every item
// here; each button inside Disputes, Tickets and Acceptance is still gated on its
// own permission.
//
// Three items: the Uptime Registry, Performance and Requests. Performance holds
// the overview, sites, reports and the published incident register as tabs;
// Requests holds disputes, tickets and acceptance. Every old path (/sites,
// /reports, /incident-register, /disputes, /support-tickets, /acceptance) still
// opens its tab, and `matchPaths` keeps the right item highlighted there.
export const CUSTOMER_NAV_GROUPS: NavGroup[] = [
  {
    label: 'Workspace',
    items: [
      {
        label: 'Uptime Registry',
        to: ROUTES.UPTIME_REGISTRY,
        icon: SignalIcon,
        permission: 'registry.read',
      },
      {
        label: 'Performance',
        to: ROUTES.PERFORMANCE,
        icon: ChartBarIcon,
        matchPaths: [
          ROUTES.HOME,
          ROUTES.CUSTOMER_SITES,
          ROUTES.CUSTOMER_REPORTS,
          ROUTES.CUSTOMER_INCIDENTS,
        ],
        permission: 'sites.read',
      },
      {
        label: 'Requests',
        to: ROUTES.CUSTOMER_REQUESTS,
        icon: ChatBubbleLeftRightIcon,
        matchPaths: [ROUTES.CUSTOMER_DISPUTES, ROUTES.CUSTOMER_TICKETS, ROUTES.CUSTOMER_ACCEPTANCE],
        permission: ['disputes.read', 'tickets.read', 'tickets.raise', 'acceptance.read'],
      },
    ],
  },
]
