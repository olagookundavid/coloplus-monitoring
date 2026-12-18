import { useEffect, useState, type ReactNode } from 'react'
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'

import { ROUTES } from '../../constants'
import { usePermissions } from '../../hooks'
import { Tabs } from '../ui'
import { DashboardPageHeader } from './DashboardPageHeader'
import { EmbeddedPageContext } from './embeddedPage'

export interface TabbedPageTab {
  value: string
  label: string
  /** Shown after the label in brackets, for example how many are open. */
  count?: number
  /** A person who lacks it never sees the tab. A list means any one of them. */
  permission?: string | string[]
  /** The page that fills the tab, rendered unchanged. */
  render: () => ReactNode
  /** Set when the page reads the record it shows from the URL (an id in the
      path). Such a tab is only mounted while it is the open one, so a page left
      hidden never reacts to another tab's id. Other tabs stay mounted once
      opened, so their filters and half-typed forms survive a switch. */
  followsUrl?: boolean
}

export interface TabbedPageProps {
  eyebrow?: string
  title: string
  subtitle?: ReactNode
  tabs: TabbedPageTab[]
  ariaLabel: string
  /** The canonical path of this hub; its tabs are ?tab= on it. */
  basePath: string
  /** The tab an old path stands for (/support-tickets is Tickets). It wins over
      ?tab=, and it keeps old links with an id opening the right record. */
  forcedTab?: string
  /** The tab to open when the URL names none; the first tab the person may see
      when left out or not allowed. */
  defaultTab?: string
}

// A hub page: one title, a row of tabs, and an existing page in each tab. The
// open tab is in the URL, so a tab can be linked and the back button works.
// Nothing here knows what a tab holds.
export function TabbedPage({
  eyebrow,
  title,
  subtitle,
  tabs,
  ariaLabel,
  basePath,
  forcedTab,
  defaultTab,
}: TabbedPageProps) {
  const { can } = usePermissions()
  const location = useLocation()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()

  const allowed = tabs.filter((tab) => !tab.permission || can(tab.permission))
  const requested = forcedTab ?? params.get('tab')
  const active =
    allowed.find((tab) => tab.value === requested) ??
    allowed.find((tab) => tab.value === defaultTab) ??
    allowed[0]

  // Tabs opened so far stay mounted (hidden) so a switch back finds the page as
  // it was left. Recorded while rendering, which React allows for state that is
  // derived from what is on screen.
  const [opened, setOpened] = useState<string[]>([])
  if (active && !opened.includes(active.value)) setOpened([...opened, active.value])

  // A ?tab= that names nothing the person may open is replaced with the tab
  // they do get, so the address bar never lies and a bad link is not a blank page.
  const tabParam = params.get('tab')
  const activeValue = active?.value
  useEffect(() => {
    if (!forcedTab && tabParam && activeValue && tabParam !== activeValue) {
      setParams({ tab: activeValue }, { replace: true })
    }
  }, [forcedTab, tabParam, activeValue, setParams])

  // Someone who may open none of the tabs has no business here.
  if (!active) return <Navigate to={ROUTES.UPTIME_REGISTRY} replace />

  function choose(value: string) {
    if (location.pathname === basePath) {
      // Other query keys belong to the page inside the tab; they do not carry over.
      setParams({ tab: value })
    } else {
      navigate(`${basePath}?tab=${encodeURIComponent(value)}`)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="print:hidden">
        <DashboardPageHeader eyebrow={eyebrow} title={title} subtitle={subtitle} />
      </div>

      {allowed.length > 1 && (
        <div className="min-w-0 -mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0 print:hidden">
          <Tabs
            aria-label={ariaLabel}
            value={active.value}
            onChange={choose}
            items={allowed.map((tab) => ({
              value: tab.value,
              label: tab.count !== undefined ? `${tab.label} (${tab.count})` : tab.label,
            }))}
          />
        </div>
      )}

      <EmbeddedPageContext.Provider value>
        {allowed.map((tab) => {
          const isActive = tab.value === active.value
          if (!isActive && (tab.followsUrl || !opened.includes(tab.value))) return null
          return (
            <div key={tab.value} hidden={!isActive} role="tabpanel" aria-label={tab.label}>
              {tab.render()}
            </div>
          )
        })}
      </EmbeddedPageContext.Provider>
    </div>
  )
}
