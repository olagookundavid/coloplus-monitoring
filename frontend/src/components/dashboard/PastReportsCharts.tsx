import { useId } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

import { formatPercent } from '../../utils'

// One day on the charts. A day nobody has figures for has null values, which
// stay a visible gap: never zero, never joined across (frontend/CLAUDE.md §11).
export interface PastDayPoint {
  /** YYYY-MM-DD, Lagos. */
  date: string
  /** Share of the day the site was UP. */
  availabilityPct: number | null
  downtimeMinutes: number | null
  /** An outage that began on an earlier day is still running into this one. */
  carriedOver: boolean
  /** Today: still going, so its figure is live and not final. */
  inProgress?: boolean
}

export interface PastReportsChartsProps {
  points: PastDayPoint[]
  /** One chart under the other even on a wide screen, for a narrow panel. */
  stacked?: boolean
}

// One solid line for availability.
const AVAILABILITY_COLOR = 'var(--color-primary-600)'
const DOWN_COLOR = 'var(--color-danger-600)'

function tick(date: string): string {
  return new Date(`${date}T12:00:00+01:00`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Africa/Lagos',
  })
}

function pct(value: number | null): string {
  return value === null ? 'No figure' : formatPercent(value)
}

interface TooltipEntry {
  dataKey: string
  name?: string
  value: number | null
  color?: string
}

function DayTooltip({
  active,
  label,
  payload,
  unit,
}: {
  active?: boolean
  label?: string
  payload?: TooltipEntry[]
  unit: 'pct' | 'min'
}) {
  if (!active || !payload || payload.length === 0 || !label) return null
  const shown = payload.filter((entry) => entry.value !== null && entry.value !== undefined)
  const entries = shown.length > 0 ? shown : payload.slice(0, 1)
  return (
    <div className="rounded-lg border border-border bg-surface p-3 text-sm shadow-lg">
      <p className="mb-1.5 font-medium text-text">{tick(label)}</p>
      {entries.map((entry) => (
        <p key={entry.dataKey} className="flex items-center gap-2">
          <span className="font-semibold text-text">
            {entry.value === null || entry.value === undefined
              ? 'No figure'
              : unit === 'pct'
                ? pct(entry.value)
                : `${Math.round(entry.value)} min`}
          </span>
          <span className="text-text-muted">{entry.name}</span>
        </p>
      ))}
    </div>
  )
}

const AXIS_TICK = { fontSize: 12, fill: 'var(--color-text-muted)' }

// Two charts for a run of days: availability a day, and the minutes DOWN a day.
// Today, still going, is drawn apart from the closed days (a hollow dot, a
// lighter bar) so it is never read as a final figure. The text table under them
// carries every number, so each chart is a picture of it and says so to screen
// readers.
export function PastReportsCharts({ points, stacked = false }: PastReportsChartsProps) {
  const hatchId = `hatch-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const withFigures = points.filter((p) => p.availabilityPct !== null).length
  const interval = Math.max(0, Math.ceil(points.length / 8) - 1)
  const hasToday = points.some((p) => p.inProgress && p.availabilityPct !== null)
  // The closed days are one solid line; today is a separate single dot.
  const data = points.map((p) => ({
    ...p,
    availabilityClosed: p.inProgress ? null : p.availabilityPct,
    availabilityToday: p.inProgress ? p.availabilityPct : null,
  }))

  return (
    <div className={`grid grid-cols-1 gap-4 ${stacked ? '' : 'xl:grid-cols-2'}`}>
      <section
        className="min-w-0 rounded-lg border border-border bg-surface p-4"
        aria-label="Availability each day"
      >
        <h3 className="text-sm font-semibold text-text">Availability each day</h3>
        <div
          role="img"
          aria-label={`Line chart of availability for ${points.length} days; ${withFigures} have a figure. The table below lists every day.`}
        >
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid horizontal vertical={false} stroke="var(--color-border)" />
              <XAxis
                dataKey="date"
                tickFormatter={tick}
                interval={interval}
                axisLine={false}
                tickLine={false}
                tick={AXIS_TICK}
              />
              <YAxis
                domain={[0, 100]}
                tickFormatter={(value: number) => `${value}%`}
                axisLine={false}
                tickLine={false}
                width={40}
                tick={AXIS_TICK}
              />
              <Tooltip content={<DayTooltip unit="pct" />} />
              <Line
                dataKey="availabilityClosed"
                name="Availability"
                stroke={AVAILABILITY_COLOR}
                strokeWidth={2}
                dot={{ r: 2.5 }}
                connectNulls={false}
                isAnimationActive={false}
              />
              <Line
                dataKey="availabilityToday"
                name="Today, in progress"
                stroke={AVAILABILITY_COLOR}
                strokeWidth={0}
                dot={{
                  r: 5,
                  fill: 'var(--color-surface)',
                  stroke: AVAILABILITY_COLOR,
                  strokeWidth: 2,
                }}
                activeDot={{ r: 6 }}
                connectNulls={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
        {hasToday && (
          <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-text-muted">
            <svg width="14" height="14" aria-hidden="true">
              <circle
                cx="7"
                cy="7"
                r="5"
                fill="var(--color-surface)"
                stroke={AVAILABILITY_COLOR}
                strokeWidth="2"
              />
            </svg>
            Hollow dot: today, still going. Its figure can change before midnight.
          </p>
        )}
        {withFigures < points.length && (
          <p className="mt-2 text-xs text-text-muted">
            A break in a line is a day with no figures. It is not zero.
          </p>
        )}
      </section>

      <section
        className="min-w-0 rounded-lg border border-border bg-surface p-4"
        aria-label="Minutes down each day"
      >
        <h3 className="text-sm font-semibold text-text">Minutes DOWN each day</h3>
        <div className="mt-2 mb-3 flex flex-col gap-1.5 text-xs text-text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-3 w-5 rounded-xs"
              style={{ backgroundColor: DOWN_COLOR }}
              aria-hidden="true"
            />
            Solid bar: DOWN that began that day
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="20" height="12" aria-hidden="true">
              <defs>
                <pattern id={`${hatchId}-key`} width="6" height="6" patternUnits="userSpaceOnUse">
                  <rect width="6" height="6" fill="var(--color-surface)" />
                  <path d="M0 6 L6 0" stroke={DOWN_COLOR} strokeWidth="2" />
                </pattern>
              </defs>
              <rect
                width="20"
                height="12"
                rx="2"
                fill={`url(#${hatchId}-key)`}
                stroke={DOWN_COLOR}
              />
            </svg>
            Hatched bar: an outage was carried over from the day before
          </span>
          {hasToday && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-3 w-5 rounded-xs border border-dashed"
                style={{ backgroundColor: DOWN_COLOR, opacity: 0.45, borderColor: DOWN_COLOR }}
                aria-hidden="true"
              />
              Light bar with a dashed edge: today, still going
            </span>
          )}
        </div>
        <div
          role="img"
          aria-label={`Bar chart of the minutes the site was DOWN each day, for ${points.length} days. The table below lists every day.`}
        >
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <defs>
                <pattern id={hatchId} width="6" height="6" patternUnits="userSpaceOnUse">
                  <rect width="6" height="6" fill="var(--color-surface)" />
                  <path d="M0 6 L6 0" stroke={DOWN_COLOR} strokeWidth="2" />
                </pattern>
              </defs>
              <CartesianGrid horizontal vertical={false} stroke="var(--color-border)" />
              <XAxis
                dataKey="date"
                tickFormatter={tick}
                interval={interval}
                axisLine={false}
                tickLine={false}
                tick={AXIS_TICK}
              />
              <YAxis
                allowDecimals={false}
                axisLine={false}
                tickLine={false}
                width={40}
                tick={AXIS_TICK}
              />
              <Tooltip content={<DayTooltip unit="min" />} />
              <Bar
                dataKey="downtimeMinutes"
                name="Minutes DOWN"
                isAnimationActive={false}
                stroke={DOWN_COLOR}
              >
                {points.map((point) => (
                  <Cell
                    key={point.date}
                    fill={point.carriedOver ? `url(#${hatchId})` : DOWN_COLOR}
                    fillOpacity={point.inProgress ? 0.45 : 1}
                    strokeDasharray={point.inProgress ? '4 2' : undefined}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  )
}
