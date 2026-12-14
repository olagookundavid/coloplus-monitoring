import type { RegistrySummaryHour } from '../../types'
import { formatDayHeading, formatPercent } from '../../utils'
import { HEAT_CELL_CLASS, type HeatCellKind } from './heatCells'
import { HeatKey } from './RegistryHeatGrid'

export interface PastReportsHourGridProps {
  /** The first to the last day of the range, YYYY-MM-DD, any order. */
  dates: string[]
  /** The hours the registry summary sent, added up across the sites in scope. */
  hours: RegistrySummaryHour[]
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour)
const WAT_MS = 3_600_000

function pad(hour: number): string {
  return String(hour).padStart(2, '0')
}

// The Lagos day and hour an ISO time falls in. Lagos has no daylight saving, so
// it is a fixed hour ahead of UTC.
function slotKey(at: string): string {
  const shifted = new Date(Date.parse(at) + WAT_MS)
  return `${shifted.toISOString().slice(0, 10)}|${shifted.getUTCHours()}`
}

interface Cell {
  kind: HeatCellKind
  label: string
}

function cellFor(hour: RegistrySummaryHour | undefined): Cell {
  if (!hour || hour.availabilityPercent === null) return { kind: 'none', label: 'no record' }
  const sites = `${hour.sites} ${hour.sites === 1 ? 'site' : 'sites'}`
  const going = hour.partial ? ', hour still going' : ''
  if (hour.downtimeMinutes <= 0) return { kind: 'up', label: `UP, ${sites}${going}` }
  if (hour.availabilityPercent <= 0) return { kind: 'down', label: `DOWN, ${sites}${going}` }
  return {
    kind: 'part',
    label: `${formatPercent(hour.availabilityPercent)} UP, ${Math.round(hour.downtimeMinutes)} min DOWN across ${sites}${going}`,
  }
}

// "Down 14:00 to 16:00" for a screen reader; part-hours count as down time.
function describeDay(cells: Cell[]): string {
  if (cells.every((c) => c.kind === 'none')) return 'No record for this day.'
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
  return runs.length === 0 ? 'Up all day.' : `Some DOWN time ${runs.join(', ')}.`
}

// One row a day and one cell an hour for all the sites in scope together, so
// "at what time of day does it go down" reads at a glance. A cell is solid
// DOWN only when every site counted was down that hour; part of the sites or
// part of the hour is a split cell and the hover text says how much. An hour
// with no figure is "no record", never UP and never zero.
export function PastReportsHourGrid({ dates, hours }: PastReportsHourGridProps) {
  const bySlot = new Map(hours.map((h) => [slotKey(h.at), h]))
  const ordered = [...dates].sort()
  return (
    <div className="flex flex-col gap-3">
      <div
        className="max-h-112 overflow-auto rounded-lg border border-border print:max-h-none print:overflow-visible"
        role="group"
        aria-label="Hour by hour record of each day for all the sites counted, Lagos time"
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
            {ordered.map((date) => {
              const cells = HOURS.map((hour) => cellFor(bySlot.get(`${date}|${hour}`)))
              return (
                <li
                  key={date}
                  className="grid min-h-8 items-center gap-px px-2 py-0.5"
                  style={{ gridTemplateColumns: '6.5rem repeat(24, minmax(0, 1fr))' }}
                  aria-label={`${formatDayHeading(date)}. ${describeDay(cells)}`}
                >
                  <span className="truncate pr-2 text-xs text-text">{formatDayHeading(date)}</span>
                  {cells.map((cell, hour) => (
                    <span
                      key={hour}
                      title={`${formatDayHeading(date)} ${pad(hour)}:00, ${cell.label}`}
                      className={`h-5 rounded-xs ${HEAT_CELL_CLASS[cell.kind]}`}
                      aria-hidden="true"
                    />
                  ))}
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
