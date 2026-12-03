import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronUpDownIcon } from '@heroicons/react/24/outline'

import { Checkbox } from './Checkbox'
import { Input } from './Input'

export interface MultiSelectOption {
  id: string
  label: string
  /** A second line under the label: a role, a region. */
  hint?: string
}

export interface MultiSelectDropdownProps {
  id: string
  options: MultiSelectOption[]
  /** The ids ticked. */
  value: string[]
  onChange: (ids: string[]) => void
  /** What the button says when nothing is ticked. */
  emptyLabel: string
  /** Under the search box when nothing is ticked. */
  emptyHelp: string
  /** "site", "person": for "3 people" and "No person matches". */
  noun: { one: string; many: string }
  /** The most that can be ticked, when there is a limit. */
  max?: number
  searchLabel: string
  /** Shown instead of the list when there is nothing to choose from. */
  noOptionsText?: string
}

// One dropdown that takes several ticks, searchable, closed by Escape or a
// click outside. The ticks are real checkboxes, so it works the same by touch
// and by keyboard. Used where a person chooses sites or people from a list that
// the server already limited to what they are allowed to pick.
export function MultiSelectDropdown({
  id,
  options,
  value,
  onChange,
  emptyLabel,
  emptyHelp,
  noun,
  max,
  searchLabel,
  noOptionsText,
}: MultiSelectDropdownProps) {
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
    () => [...options].sort((a, b) => a.label.localeCompare(b.label)),
    [options]
  )
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? sorted.filter((o) => `${o.label} ${o.hint ?? ''}`.toLowerCase().includes(q)) : sorted
  }, [sorted, query])

  const chosen = new Set(value)
  const atLimit = max !== undefined && value.length >= max
  const summary =
    value.length === 0
      ? emptyLabel
      : value.length === 1
        ? (options.find((o) => o.id === value[0])?.label ?? `1 ${noun.one}`)
        : `${value.length} ${noun.many}`

  function toggle(optionId: string) {
    if (chosen.has(optionId)) onChange(value.filter((v) => v !== optionId))
    else if (!atLimit) onChange([...value, optionId])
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
        <span className="truncate">{summary}</span>
        <ChevronUpDownIcon className="h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
      </button>
      {open && (
        <div className="absolute left-0 z-50 mt-1 w-[min(22rem,calc(100vw-2rem))] rounded-lg border border-border bg-surface p-3 shadow-lg">
          {options.length === 0 ? (
            <p className="text-sm text-text-muted">{noOptionsText ?? 'Nothing to choose from.'}</p>
          ) : (
            <>
              <Input
                type="search"
                placeholder={searchLabel}
                aria-label={searchLabel}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <div className="mt-2 flex items-center justify-between text-sm text-text-muted">
                <span>
                  {value.length === 0 ? emptyHelp : `${value.length} of ${options.length} ticked`}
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
              <ul
                className="mt-1 max-h-64 overflow-y-auto"
                role="listbox"
                aria-multiselectable="true"
              >
                {shown.map((option) => {
                  const on = chosen.has(option.id)
                  return (
                    <li key={option.id} role="option" aria-selected={on}>
                      <Checkbox
                        id={`${id}-${option.id}`}
                        checked={on}
                        disabled={!on && atLimit}
                        onChange={() => toggle(option.id)}
                        label={option.label}
                        hint={option.hint}
                      />
                    </li>
                  )
                })}
                {shown.length === 0 && (
                  <li className="py-2 text-sm text-text-muted">No {noun.one} matches.</li>
                )}
              </ul>
              {atLimit && (
                <p className="mt-2 text-sm text-text-muted">
                  Up to {max} {noun.many} at a time.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
