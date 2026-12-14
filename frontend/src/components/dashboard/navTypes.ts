import type { ComponentType, SVGProps } from 'react'

export interface NavItem {
  label: string
  to: string
  icon: ComponentType<SVGProps<SVGSVGElement>>
  /** Checked via usePermissions().can(); absent means "visible to any signed-in
      user." A list is "any of" -- any one held permission shows the item. */
  permission?: string | string[]
  /** Hides an otherwise-visible item from anyone who ALSO holds one of these
      permissions -- for a role whose permissions are a subset of one or more
      other roles' (auditor's five permissions are each also held by admin,
      and some by reporter/supervisor too), so those other roles' sidebars
      don't show a confusing duplicate section. Same "any of" semantics as
      `permission`. */
  excludePermission?: string | string[]
  /** Also needed, every one of them ("all of"), on top of `permission`: for an
      item inside one role's group that needs a permission other roles hold too
      (the NOC Manager's Audit log needs audit.read as well as reports.review). */
  alsoRequire?: string[]
  badge?: number
  /** Other paths that belong under this item, so it stays highlighted there.
      Each matches itself and anything beneath it ("/disputes" also covers
      "/disputes/123"); "/" matches only itself. */
  matchPaths?: string[]
  /** On the mobile bottom nav, always goes in the "More" menu rather than
      taking a bar slot -- even when there's room to spare. Sidebar ignores
      this; desktop has no slot limit to protect. */
  alwaysInMore?: boolean
}

export interface NavGroup {
  label: string
  items: NavItem[]
}
