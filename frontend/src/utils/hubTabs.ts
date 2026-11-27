// Which tab of a hub an old path stands for. Every path that used to be a page
// of its own still opens, as its hub with that tab; a path matches itself and
// anything beneath it, so /support-tickets/123 is still the Tickets tab.
export function tabForPath(
  pathname: string,
  oldPaths: Record<string, string>
): string | undefined {
  for (const [path, tab] of Object.entries(oldPaths)) {
    if (path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(`${path}/`)) {
      return tab
    }
  }
  return undefined
}
