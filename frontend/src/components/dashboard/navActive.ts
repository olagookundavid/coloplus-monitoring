import type { NavItem } from './navTypes'

function covers(base: string, pathname: string): boolean {
  if (base === '/') return pathname === '/'
  return pathname === base || pathname.startsWith(`${base}/`)
}

// An item is active on its own path, anything beneath it, and the legacy paths
// that now live inside it as tabs.
export function isNavItemActive(item: NavItem, pathname: string): boolean {
  return [item.to, ...(item.matchPaths ?? [])].some((base) => covers(base, pathname))
}

// What a person's nav shows: each item's permission, and no item hidden from
// someone who also holds an excluding permission; the same path is listed once.
export function visibleNavItems(
  nav: { items: NavItem[] }[],
  can: (permission: string | string[]) => boolean
): NavItem[] {
  const seen = new Set<string>()
  const out: NavItem[] = []
  for (const group of nav) {
    for (const item of group.items) {
      if (item.permission && !can(item.permission)) continue
      if (item.alsoRequire && !item.alsoRequire.every((permission) => can(permission))) continue
      if (item.excludePermission && can(item.excludePermission)) continue
      if (seen.has(item.to)) continue
      seen.add(item.to)
      out.push(item)
    }
  }
  return out
}
