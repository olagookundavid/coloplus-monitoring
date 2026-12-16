import { useEffect, useRef, useState } from 'react'
import { EllipsisHorizontalIcon } from '@heroicons/react/24/outline'
import { Link, useLocation } from 'react-router-dom'

import { usePermissions } from '../../hooks'
import { isNavItemActive, visibleNavItems } from './navActive'
import type { NavGroup, NavItem } from './navTypes'

export interface BottomNavProps {
  nav: NavGroup[]
}

// A phone bar fits about five targets. With more entries the first four stay on
// the bar and the rest go behind "More"; with five or fewer there is no More --
// unless an item is marked `alwaysInMore`, which always reserves it a spot
// there instead of the bar, however few items there are.
const BAR_SLOTS = 5

const itemClass = (active: boolean) =>
  `relative flex min-h-11 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-2 text-xs font-medium ${
    active ? 'text-primary-700' : 'text-text-muted'
  }`

export function BottomNav({ nav }: BottomNavProps) {
  const location = useLocation()
  const { can } = usePermissions()
  const [moreOpen, setMoreOpen] = useState(false)
  const moreRef = useRef<HTMLDivElement>(null)

  // No room for section headers on a phone-width bottom bar -- groups are
  // flattened back into one row. The same rules as the sidebar apply (the
  // permission, the exclusion and one entry per path), so a phone shows exactly
  // what a desktop shows.
  const visibleNav = visibleNavItems(nav, can)
  const barCandidates = visibleNav.filter((item) => !item.alwaysInMore)
  const hasPinned = barCandidates.length < visibleNav.length
  const overflow = hasPinned || barCandidates.length > BAR_SLOTS
  // Both lists are filtered back out of visibleNav, not reassembled from the
  // pieces above, so a pinned item lands in More exactly where it's declared
  // in the nav -- not always shoved to the end, after whatever else overflowed.
  const onBarItems = new Set(overflow ? barCandidates.slice(0, BAR_SLOTS - 1) : barCandidates)
  const onBar = visibleNav.filter((item) => onBarItems.has(item))
  const inMore = overflow ? visibleNav.filter((item) => !onBarItems.has(item)) : []
  const moreActive = inMore.some((item) => isNavItemActive(item, location.pathname))

  // The menu closes when an entry is chosen, on Escape and on a tap outside it.
  useEffect(() => {
    if (!moreOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false)
    }
    const onPointer = (event: PointerEvent) => {
      if (moreRef.current && !moreRef.current.contains(event.target as Node)) setMoreOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [moreOpen])

  const renderLink = (item: NavItem) => {
    const isActive = isNavItemActive(item, location.pathname)
    const Icon = item.icon
    return (
      <Link
        key={item.to}
        to={item.to}
        aria-current={isActive ? 'page' : undefined}
        className={itemClass(isActive)}
      >
        <Icon className="h-5 w-5" aria-hidden="true" />
        <span className="w-full truncate text-center">{item.label}</span>
        {Boolean(item.badge) && (
          <span
            className="absolute right-1/4 top-1.5 h-2 w-2 rounded-full bg-danger"
            aria-hidden="true"
          />
        )}
      </Link>
    )
  }

  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-40 flex border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden"
    >
      {onBar.map(renderLink)}
      {overflow && (
        <div ref={moreRef} className="relative flex flex-1">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((open) => !open)}
            className={`${itemClass(moreActive || moreOpen)} w-full cursor-pointer`}
          >
            <EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" />
            <span className="w-full truncate text-center">More</span>
            {inMore.some((item) => Boolean(item.badge)) && (
              <span
                className="absolute right-1/4 top-1.5 h-2 w-2 rounded-full bg-danger"
                aria-hidden="true"
              />
            )}
          </button>
          {moreOpen && (
            <ul
              role="menu"
              className="absolute bottom-full right-2 mb-2 flex min-w-48 max-w-[calc(100vw-1rem)] flex-col rounded-lg border border-border bg-surface p-1 shadow-lg"
            >
              {inMore.map((item) => {
                const isActive = isNavItemActive(item, location.pathname)
                const Icon = item.icon
                return (
                  <li key={item.to} role="none">
                    <Link
                      to={item.to}
                      role="menuitem"
                      onClick={() => setMoreOpen(false)}
                      aria-current={isActive ? 'page' : undefined}
                      className={`flex min-h-11 items-center gap-2.5 rounded-md px-3 text-sm font-medium ${
                        isActive
                          ? 'bg-primary-soft text-primary-700'
                          : 'text-text hover:bg-surface-subtle'
                      }`}
                    >
                      <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{item.label}</span>
                      {Boolean(item.badge) && (
                        <span className="ml-auto rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-white">
                          {item.badge}
                        </span>
                      )}
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </nav>
  )
}
