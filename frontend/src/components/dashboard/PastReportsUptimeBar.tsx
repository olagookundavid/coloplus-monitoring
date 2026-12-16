import { formatDayHeading, formatMinutesTotal, formatPercent } from '../../utils'
import type { PastDayPoint } from './PastReportsCharts'

export interface PastReportsUptimeBarProps {
  points: PastDayPoint[]
}

type BarKind = 'up' | 'down' | 'none'

function kindOf(point: PastDayPoint): BarKind {
  if (point.availabilityPct === null) return 'none'
  return (point.downtimeMinutes ?? 0) > 0 ? 'down' : 'up'
}

// Colour is never the only signal: DOWN days are a taller, solid red bar with
// the word in the hover text and in the sentence below, a day with no figure is
// a dotted outline (a gap, never UP), and today, still going, has a dashed edge.
const BAR_CLASS: Record<BarKind, string> = {
  up: 'h-10 bg-primary-600',
  down: 'h-10 bg-danger-600',
  none: 'h-10 border border-dotted border-border bg-surface-subtle',
}

function barTitle(point: PastDayPoint, kind: BarKind): string {
  const day = formatDayHeading(point.date)
  if (kind === 'none') return `${day}: no record`
  const going = point.inProgress ? ' (day in progress)' : ''
  const pct = formatPercent(point.availabilityPct)
  return kind === 'up'
    ? `${day}: UP all day, ${pct}${going}`
    : `${day}: ${pct} UP, ${formatMinutesTotal(point.downtimeMinutes ?? 0)} DOWN${going}`
}

// The status-page style uptime chart: one bar for every day of the range, in
// order, so a run of days reads as a single line of UP and DOWN. It draws the
// same daily figures as the charts below it.
export function PastReportsUptimeBar({ points }: PastReportsUptimeBarProps) {
  const first = points[0]
  const last = points[points.length - 1]
  if (!first || !last) return null
  const kinds = points.map(kindOf)
  const withFigures = kinds.filter((k) => k !== 'none').length
  const downDays = kinds.filter((k) => k === 'down').length
  const summary =
    withFigures === 0
      ? 'No day in this period has figures yet.'
      : downDays === 0
        ? `UP on every one of the ${withFigures} ${withFigures === 1 ? 'day' : 'days'} with figures.`
        : `${downDays} of ${withFigures} ${withFigures === 1 ? 'day' : 'days'} had DOWN time (red bars); the other ${withFigures - downDays} were UP all day.`

  return (
    <section
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-surface p-4 print:break-inside-avoid"
      aria-label="Uptime for each day"
    >
      <h3 className="text-sm font-semibold text-text">Uptime for each day</h3>
      <div
        role="img"
        aria-label={`Uptime bar for ${points.length} days, ${formatDayHeading(first.date)} to ${formatDayHeading(last.date)}. ${summary}`}
        className="flex items-end gap-px"
      >
        {points.map((point) => (
          <span
            key={point.date}
            title={barTitle(point, kindOf(point))}
            className={`min-w-0.5 flex-1 rounded-xs ${BAR_CLASS[kindOf(point)]} ${
              point.inProgress ? 'opacity-60 outline-1 outline-dashed outline-text-muted' : ''
            }`}
          />
        ))}
      </div>
      <div className="flex justify-between text-xs text-text-muted" aria-hidden="true">
        <span>{formatDayHeading(first.date)}</span>
        <span>{formatDayHeading(last.date)}</span>
      </div>
      <p className="text-sm text-text-muted">{summary}</p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted" aria-label="Key">
        {(
          [
            ['up', 'UP all day'],
            ['down', 'Some DOWN time'],
            ['none', 'No record'],
          ] as [BarKind, string][]
        ).map(([kind, label]) => (
          <li key={kind} className="inline-flex items-center gap-1.5">
            <span
              className={`inline-block h-3 w-5 rounded-xs ${BAR_CLASS[kind].replace('h-10', '')}`}
              aria-hidden="true"
            />
            {label}
          </li>
        ))}
        {points.some((p) => p.inProgress) && (
          <li className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-3 w-5 rounded-xs bg-primary-600 opacity-60 outline-1 outline-dashed outline-text-muted"
              aria-hidden="true"
            />
            Today, still going
          </li>
        )}
      </ul>
    </section>
  )
}
