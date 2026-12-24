import {
  ChatBubbleLeftRightIcon,
  ChartBarIcon,
  ClipboardDocumentCheckIcon,
  ClipboardDocumentListIcon,
  Cog6ToothIcon,
  DocumentTextIcon,
  MapIcon,
  SignalIcon,
  UserGroupIcon,
} from '@heroicons/react/24/outline'

import { ROUTES } from '../../constants'
import { FuelIcon } from '../icons'
import type { NavGroup, NavItem } from './navTypes'

// The sidebar each role sees (owner direction: a shorter sidebar, every page
// still reachable). The Uptime Registry is first for everyone.
//   Reporter:      Uptime Registry, Reports
//   Supervisor:    Uptime Registry, Approvals, Customer requests, Performance,
//                  and (the NOC Manager) Sites, Users and Audit log
//   Administrator: Uptime Registry, Approvals, Customer requests, Performance,
//                  Sites, Users, Audit log, and Settings under System
//   Auditor:       Uptime Registry, Performance, Audit log
//   Anyone else:   Uptime Registry (and Diesel), e.g. the Diesel Manager
//   Diesel is added to each group for whoever holds fuel.record or fuel.configure.
//
// The pages that left the sidebar did not go away. Customer requests, Performance,
// Sites and Settings are hubs that hold them as tabs, and every old path still
// opens (the hub with that tab); `matchPaths` keeps the right item highlighted
// there.
//
// Each role has its own "Workspace" group, gated on a permission only that role
// holds (roles.manage, which marks the administrator / reports.review /
// reports.create), so a person sees exactly one group and no item twice. The
// NOC Manager (reports.review plus users.manage, no roles.manage) gets Sites and
// Users inside its own group, excluded for the administrator, who has them in the
// administrator group. The Sidebar filters each group's items by
// permission independently: gating every copy of a shared item on a permission
// several roles hold would show it once per group. An auditor holds no permission
// of its own (each of its permissions is also held by another role), so its items
// carry `excludePermission` instead.
const AUDITOR_HOME_EXCLUDES = ['roles.manage', 'users.manage', 'reports.review', 'reports.create']
// A role that holds none of the keys above nor audit.read (the Diesel Manager,
// DECISIONS 100, or any role an administrator makes) gets its own Workspace
// group on registry.read, so its sidebar is never empty.
const OTHER_HOME_EXCLUDES = [...AUDITOR_HOME_EXCLUDES, 'audit.read', 'published.read']

// Where each hub's old pages now live, for highlighting.
const PERFORMANCE_PATHS = [
  ROUTES.OPS_OVERVIEW,
  ROUTES.OPS_SUPERVISOR_OVERVIEW,
  ROUTES.OPS_AUDITOR_OVERVIEW,
  ROUTES.OPS_SUPERVISOR_SITES,
  ROUTES.OPS_SUPERVISOR_INCIDENTS,
  ROUTES.OPS_ISSUED_EXPORTS,
  ROUTES.OPS_CALCULATION_RUNS,
  ROUTES.OPS_MAINTENANCE,
]
const REQUEST_PATHS = [ROUTES.OPS_SUPERVISOR_DISPUTES, ROUTES.OPS_SUPERVISOR_TICKETS]

const registry = (gate: Pick<NavItem, 'permission' | 'excludePermission'>): NavItem => ({
  label: 'Uptime Registry',
  to: ROUTES.UPTIME_REGISTRY,
  icon: SignalIcon,
  ...gate,
})

const performance = (gate: Pick<NavItem, 'permission' | 'excludePermission'>): NavItem => ({
  label: 'Performance',
  to: ROUTES.PERFORMANCE,
  icon: ChartBarIcon,
  matchPaths: PERFORMANCE_PATHS,
  ...gate,
})

// The diesel screen across all sites: for whoever records fuel or sets a site's
// fuel settings, inside one group (alsoRequire carries that group's own key).
// fuel.read is what the route itself asks for.
const diesel = (groupKey: string, excludePermission?: string[]): NavItem => ({
  label: 'Diesel',
  to: ROUTES.FUEL,
  icon: FuelIcon,
  permission: ['fuel.record', 'fuel.configure'],
  alsoRequire: [groupKey, 'fuel.read'],
  excludePermission,
})

const approvals = (permission: string): NavItem => ({
  label: 'Approvals',
  to: ROUTES.OPS_APPROVALS,
  icon: ClipboardDocumentCheckIcon,
  permission,
})

const customerRequests = (permission: string): NavItem => ({
  label: 'Customer requests',
  to: ROUTES.OPS_CUSTOMER_REQUESTS,
  icon: ChatBubbleLeftRightIcon,
  matchPaths: REQUEST_PATHS,
  permission,
  // Owner direction: on the phone bottom nav this sits in "More", not on the
  // bar itself.
  alwaysInMore: true,
})

// buildOpsNavGroups takes a live count of the reporter's own reports sent back
// for correction, shown on their Reports item; a zero-arg call renders it without one.
export function buildOpsNavGroups(correctionsBadge = 0): NavGroup[] {
  return [
    {
      label: 'Workspace',
      items: [
        registry({ permission: 'roles.manage' }),
        approvals('roles.manage'),
        customerRequests('roles.manage'),
        performance({ permission: 'roles.manage' }),
        {
          label: 'Sites',
          to: ROUTES.OPS_SITES,
          icon: MapIcon,
          matchPaths: [ROUTES.OPS_SITE_ASSIGNMENTS],
          permission: 'roles.manage',
        },
        {
          label: 'Users',
          to: ROUTES.OPS_USERS,
          icon: UserGroupIcon,
          permission: 'roles.manage',
        },
        {
          label: 'Audit log',
          to: ROUTES.OPS_AUDIT_LOG,
          icon: ClipboardDocumentListIcon,
          permission: 'roles.manage',
        },
        diesel('roles.manage'),
      ],
    },
    {
      label: 'Workspace',
      items: [
        registry({ permission: 'reports.review' }),
        approvals('reports.review'),
        customerRequests('reports.review'),
        performance({ permission: 'reports.review' }),
        {
          label: 'Sites',
          to: ROUTES.OPS_SITES,
          icon: MapIcon,
          matchPaths: [ROUTES.OPS_SITE_ASSIGNMENTS],
          permission: 'users.manage',
          excludePermission: 'roles.manage',
        },
        {
          label: 'Users',
          to: ROUTES.OPS_USERS,
          icon: UserGroupIcon,
          permission: 'users.manage',
          excludePermission: 'roles.manage',
        },
        {
          // The NOC Manager reads the audit log (the CEO's table). Gated on this
          // group's own permission plus audit.read, and hidden from the
          // administrator, who has it in the administrator group.
          label: 'Audit log',
          to: ROUTES.OPS_AUDIT_LOG,
          icon: ClipboardDocumentListIcon,
          permission: 'reports.review',
          alsoRequire: ['audit.read'],
          excludePermission: 'roles.manage',
        },
        diesel('reports.review'),
      ],
    },
    {
      label: 'Workspace',
      items: [
        registry({ permission: 'reports.create' }),
        {
          label: 'Earlier reports',
          to: ROUTES.OPS_DAILY_REPORTS,
          icon: DocumentTextIcon,
          matchPaths: [ROUTES.OPS_CORRECTIONS],
          permission: 'reports.create',
          badge: correctionsBadge || undefined,
        },
        diesel('reports.create'),
      ],
    },
    {
      label: 'Workspace',
      items: [
        registry({ permission: 'audit.read', excludePermission: AUDITOR_HOME_EXCLUDES }),
        performance({ permission: 'audit.read', excludePermission: AUDITOR_HOME_EXCLUDES }),
        {
          label: 'Audit log',
          to: ROUTES.OPS_AUDIT_LOG,
          icon: ClipboardDocumentListIcon,
          permission: 'audit.read',
          excludePermission: AUDITOR_HOME_EXCLUDES,
        },
        diesel('audit.read', AUDITOR_HOME_EXCLUDES),
      ],
    },
    {
      label: 'Workspace',
      items: [
        registry({ permission: 'registry.read', excludePermission: OTHER_HOME_EXCLUDES }),
        diesel('registry.read', OTHER_HOME_EXCLUDES),
      ],
    },
    {
      label: 'System',
      items: [
        {
          label: 'Settings',
          to: ROUTES.OPS_SETTINGS,
          icon: Cog6ToothIcon,
          matchPaths: [ROUTES.OPS_EMAIL_LOG, ROUTES.OPS_PERIODS],
          permission: 'roles.manage',
        },
      ],
    },
  ]
}

export const OPS_NAV_GROUPS: NavGroup[] = buildOpsNavGroups()
