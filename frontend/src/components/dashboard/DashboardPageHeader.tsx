import type { ReactNode } from 'react'
import { ChevronLeftIcon } from '@heroicons/react/24/outline'

import { ButtonLink } from '../ui'
import { useEmbeddedPage } from './embeddedPage'

export interface DashboardPageHeaderProps {
  eyebrow?: string
  title: string
  subtitle?: ReactNode
  actions?: ReactNode
  back?: { to: string; label: string }
}

// frontend/CLAUDE.md §5 — exactly this prop list, no filter props bolted on
// (DashboardFilterBar is a sibling the page renders separately below).
export function DashboardPageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
  back,
}: DashboardPageHeaderProps) {
  const embedded = useEmbeddedPage()
  // Inside a hub tab the hub already carries the page's h1 and the tab carries
  // the section name, so a second big title would only repeat it. A header with
  // a back link (a record's detail view) keeps its title, smaller.
  if (embedded && !back) {
    if (!subtitle && !actions) return <h2 className="sr-only">{title}</h2>
    return (
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <h2 className="sr-only">{title}</h2>
        {subtitle ? <div className="min-w-0 text-sm text-text-muted">{subtitle}</div> : <span />}
        {actions && <div className="flex flex-wrap items-center gap-2 sm:shrink-0">{actions}</div>}
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        {back && (
          <ButtonLink to={back.to} variant="link" size="sm" icon={ChevronLeftIcon} className="mb-2">
            {back.label}
          </ButtonLink>
        )}
        {eyebrow && (
          <p className="text-sm font-semibold uppercase tracking-wide text-primary-600">
            {eyebrow}
          </p>
        )}
        {embedded ? (
          <h2 className="mt-1 text-xl font-semibold text-text">{title}</h2>
        ) : (
          <h1 className="mt-1 text-2xl font-bold text-text sm:text-3xl">{title}</h1>
        )}
        {subtitle && <div className="mt-1 text-sm text-text-muted">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 sm:shrink-0">{actions}</div>}
    </div>
  )
}
