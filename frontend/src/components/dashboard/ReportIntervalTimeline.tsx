import type { PowerInterval } from '../../types'

export interface ReportIntervalTimelineProps {
  /** The reporting day, yyyy-mm-dd (WAT). */
  reportDate: string
  intervals: PowerInterval[]
}

const DAY_MS = 24 * 3_600_000

function dayStartMs(reportDate: string): number {
  return new Date(`${reportDate}T00:00:00+01:00`).getTime()
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Africa/Lagos',
  })
}

function wording(interval: PowerInterval): string {
  if (interval.state === 'outage') return 'Outage'
  if (interval.source === 'generator') return 'Served by generator'
  if (interval.source === 'grid') return 'Served by grid'
  return interval.source ? `Served by ${interval.source}` : 'Served'
}

function tint(interval: PowerInterval): string {
  if (interval.state === 'outage') return 'bg-danger-50 text-danger-600'
  if (interval.source === 'generator') return 'bg-warning-soft text-warning-700'
  return 'bg-primary-soft text-primary-700'
}

// A read-only view of a report's periods across the day, for a report the uptime
// registry drafted. Every stretch is named in words as well as shown in colour,
// and a stretch nobody reported stays a visible gap (never filled in).
export function ReportIntervalTimeline({ reportDate, intervals }: ReportIntervalTimelineProps) {
  const start = dayStartMs(reportDate)
  const ordered = [...intervals].sort((a, b) => a.start.localeCompare(b.start))

  if (ordered.length === 0) {
    return (
      <p className="rounded-lg bg-surface-subtle p-3 text-sm text-text-muted">
        No periods on this report yet.
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <div
        className="relative flex h-8 overflow-hidden rounded bg-surface-subtle"
        role="img"
        aria-label="The day's periods, midnight to midnight, Lagos time"
      >
        {ordered.map((interval, index) => {
          const from = Math.max(new Date(interval.start).getTime(), start)
          const to = Math.min(new Date(interval.end).getTime(), start + DAY_MS)
          if (to <= from) return null
          return (
            <span
              key={`${interval.start}-${index}`}
              className={`absolute inset-y-0 flex items-center justify-center overflow-hidden text-xs font-bold ${tint(interval)}`}
              style={{
                left: `${((from - start) / DAY_MS) * 100}%`,
                width: `${((to - from) / DAY_MS) * 100}%`,
              }}
              title={`${wording(interval)} ${clock(interval.start)} to ${clock(interval.end)}`}
            />
          )
        })}
      </div>
      <div className="flex justify-between text-xs text-text-muted" aria-hidden="true">
        <span>00:00</span>
        <span>06:00</span>
        <span>12:00</span>
        <span>18:00</span>
        <span>24:00</span>
      </div>
      <ul className="flex flex-col gap-1 text-sm">
        {ordered.map((interval, index) => (
          <li key={`${interval.start}-row-${index}`} className="flex flex-wrap gap-x-2">
            <span className="font-medium text-text">{wording(interval)}</span>
            <span className="text-text-muted">
              {clock(interval.start)} to {clock(interval.end)} WAT
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
