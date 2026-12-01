import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronUpDownIcon } from '@heroicons/react/24/outline'

import type { RegistryBoardSite } from '../../types'
import { Checkbox, Input } from '../ui'

export interface SitePickerProps {
  id: string
  sites: RegistryBoardSite[]
  /** The ids chosen; empty means every site. */
  value: string[]
  onChange: (ids: string[]) => void
  /** The most the server takes in one question. */
  max: number
}

function summaryLabel(sites: RegistryBoardSite[], value: string[]): string {
  if (value.length === 0) return 'All sites'
  if (value.length === 1) {
    return sites.find((site) => site.siteId === value[0])?.siteName ?? '1 site'
  }
  return `${value.length} sites`
}

// Choose one site, several, or none (all). A small search box narrows the list;
// the choice is made with ticks so it works the same by touch and by keyboard.
export function SitePicker({ id, sites, value, onChange, max }: SitePickerProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onPointer(event: MouseEvent | TouchEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('touchstart', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('touchstart', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const sorted = useMemo(
    () => [...sites].sort((a, b) => a.siteName.localeCompare(b.siteName)),
    [sites]
  )
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q
      ? sorted.filter((site) =>
          `${site.siteName} ${site.state} ${site.customerSiteCode}`.toLowerCase().includes(q)
        )
      : sorted
  }, [sorted, query])

  const chosen = new Set(value)
  const atLimit = value.length >= max

  function toggle(siteId: string) {
    if (chosen.has(siteId)) onChange(value.filter((v) => v !== siteId))
    else if (!atLimit) onChange([...value, siteId])
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 text-left text-sm text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <span className="truncate">{summaryLabel(sites, value)}</span>
        <ChevronUpDownIcon className="h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
      </button>
      {open && (
        <div className="absolute left-0 z-20 mt-1 w-[min(22rem,calc(100vw-2rem))] rounded-lg border border-border bg-surface p-3 shadow-lg">
          <Input
            type="search"
            placeholder="Find a site or state"
            aria-label="Find a site"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="mt-2 flex items-center justify-between text-sm text-text-muted">
            <span>
              {value.length === 0
                ? 'Nothing ticked: all sites'
                : `${value.length} of ${sites.length} ticked`}
            </span>
            {value.length > 0 && (
              <button
                type="button"
                className="min-h-11 px-2 font-medium text-primary hover:underline"
                onClick={() => onChange([])}
              >
                Clear
              </button>
            )}
          </div>
          <ul className="mt-1 max-h-64 overflow-y-auto" role="listbox" aria-multiselectable="true">
            {shown.map((site) => {
              const on = chosen.has(site.siteId)
              return (
                <li key={site.siteId} role="option" aria-selected={on}>
                  <Checkbox
                    id={`${id}-${site.siteId}`}
                    checked={on}
                    disabled={!on && atLimit}
                    onChange={() => toggle(site.siteId)}
                    label={site.siteName}
                    hint={
                      [site.state, site.customerSiteCode].filter(Boolean).join(' · ') || undefined
                    }
                  />
                </li>
              )
            })}
            {shown.length === 0 && (
              <li className="py-2 text-sm text-text-muted">No site matches.</li>
            )}
          </ul>
          {atLimit && <p className="mt-2 text-sm text-text-muted">Up to {max} sites at a time.</p>}
        </div>
      )}
    </div>
  )
}
