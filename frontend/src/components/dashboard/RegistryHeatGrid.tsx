import type { RegistryDay, RegistryHour } from '../../types'
import { formatDayHeading } from '../../utils'
import { HEAT_CELL_CLASS, type HeatCellKind } from './heatCells'

export interface RegistryHeatGridProps {
  /** The days to draw, any order. */
  days: RegistryDay[]
  /** Opens one day in the site panel. */
  onOpenDay?: (date: string) => void
  nowMs: number
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour)

function pad(hour: number): string {
  return String(hour).padStart(2, '0')
}

type CellKind = HeatCellKind

interface Cell {
  kind: CellKind
  label: string
}

// One hour of one day. An hour with no figure is "no record", never UP.
function cellFor(day: RegistryDay, hour: number): Cell {
  const entry: RegistryHour | undefined = day.hours.find((h) => h.hour === hour)
  if (!entry) return { kind: 'none', label: 'no record' }
  if (entry.status === 'down') return { kind: 'down', label: 'DOWN' }
  if (entry.status === 'pending_confirmation') {
    return { kind: 'pending', label: 'pending confirmation (counted as UP)' }
  }
  if (entry.status === 'mixed') {
    return { kind: 'part', label: `DOWN for ${Math.round(entry.downMinutes)} min of the hour` }
  }
  return { kind: 'up', label: 'UP' }
}

// "Down 14:00 to 16:00", the day in a sentence for screen readers.
function describeDay(day: RegistryDay, cells: Cell[]): string {
  if (day.hours.length === 0) return 'No record for this day.'
  const runs: string[] = []
  let start: number | null = null
  cells.forEach((cell, hour) => {
    const down = cell.kind === 'down' || cell.kind === 'part'
    if (down && start === null) start = hour
    if ((!down || hour === 23) && start !== null) {
      const end = down && hour === 23 ? 24 : hour
      runs.push(`${pad(start)}:00 to ${pad(end % 24)}:00`)
      start = null
    }
  })
  return runs.length === 0 ? 'Up all day.' : `Down ${runs.join(', ')}.`
}

// The hours of each day in the range, one row a day, so "from this time to this
// time it was DOWN" can be read at a glance. Each row opens its day.
export function RegistryHeatGrid({ days, onOpenDay }: RegistryHeatGridProps) {
  const ordered = [...days].sort((a, b) => (a.date < b.date ? -1 : 1))
  return (
    <div className="flex flex-col gap-3">
      <div
        className="max-h-112 overflow-auto rounded-lg border border-border print:max-h-none print:overflow-visible"
        role="group"
        aria-label="Hour by hour record of each day, Lagos time"
      >
        <div className="min-w-130">
          <div
            className="sticky top-0 z-10 grid items-end gap-px border-b border-border bg-surface px-2 py-1 text-[10px] text-text-muted"
            style={{ gridTemplateColumns: '6.5rem repeat(24, minmax(0, 1fr))' }}
            aria-hidden="true"
          >
            <span />
            {HOURS.map((hour) => (
              <span key={hour} className="text-center">
                {hour % 3 === 0 ? pad(hour) : ''}
              </span>
            ))}
          </div>
          <ul className="flex flex-col">
            {ordered.map((day) => {
              const cells = HOURS.map((hour) => cellFor(day, hour))
              const sentence = describeDay(day, cells)
              return (
                <li key={day.date}>
                  <button
                    type="button"
                    onClick={() => onOpenDay?.(day.date)}
                    className="grid min-h-8 w-full cursor-pointer items-center gap-px px-2 py-0.5 text-left hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-primary"
                    style={{ gridTemplateColumns: '6.5rem repeat(24, minmax(0, 1fr))' }}
                    aria-label={`${formatDayHeading(day.date)}. ${sentence} Opens the day.`}
                  >
                    <span className="truncate pr-2 text-xs text-text">
                      {formatDayHeading(day.date)}
                    </span>
                    {cells.map((cell, hour) => (
                      <span
                        key={hour}
                        title={`${formatDayHeading(day.date)} ${pad(hour)}:00, ${cell.label}`}
                        className={`h-5 rounded-xs ${HEAT_CELL_CLASS[cell.kind]}`}
                        aria-hidden="true"
                      />
                    ))}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      </div>
      <HeatKey />
    </div>
  )
}

/** The key under every hour-by-day grid: colour is never the only signal. */
export function HeatKey() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted" aria-label="Key">
      {(
        [
          ['up', 'UP'],
          ['pending', 'Pending confirmation'],
          ['part', 'Part of the hour DOWN'],
          ['down', 'DOWN'],
          ['none', 'No record'],
        ] as [HeatCellKind, string][]
      ).map(([kind, label]) => (
        <li key={kind} className="inline-flex items-center gap-1.5">
          <span
            className={`inline-block h-3 w-5 rounded-xs ${HEAT_CELL_CLASS[kind]}`}
            aria-hidden="true"
          />
          {label}
        </li>
      ))}
    </ul>
  )
}
