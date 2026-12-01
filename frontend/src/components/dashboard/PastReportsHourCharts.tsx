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

import { formatPercent, timeAxisLabel, timeAxisTicks, type HourPoint } from '../../utils'

export interface PastReportsHourChartsProps {
  points: HourPoint[]
  /** One chart under the other even on a wide screen, for a narrow panel. */
  stacked?: boolean
}

const AVAILABILITY_COLOR = 'var(--color-primary-600)'
const DOWN_COLOR = 'var(--color-danger-600)'
const AXIS_TICK = { fontSize: 12, fill: 'var(--color-text-muted)' }

function hourTitle(at: number): string {
  const day = new Date(at).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'Africa/Lagos',
  })
  const from = new Date(at).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Africa/Lagos',
  })
  const to = new Date(at + 3_600_000).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Africa/Lagos',
  })
  return `${day}, ${from} to ${to}`
}

interface TooltipProps {
  active?: boolean
  payload?: { payload: HourPoint & { availabilityDone: number | null } }[]
  unit: 'pct' | 'min'
}

function HourTooltip({ active, payload, unit }: TooltipProps) {
  const point = payload?.[0]?.payload
  if (!active || !point) return null
  const value = unit === 'pct' ? point.availabilityPct : point.downMinutes
  return (
    <div className="rounded-lg border border-border bg-surface p-3 text-sm shadow-lg">
      <p className="mb-1 font-medium text-text">{hourTitle(point.at)}</p>
      <p className="text-text-muted">
        {value === null
          ? 'No figure'
          : unit === 'pct'
            ? formatPercent(value)
            : `${Math.round(value)} min DOWN`}
        {point.inProgress && value !== null ? ', hour still going' : ''}
      </p>
    </div>
  )
}

// The two charts of a short range (one or two days), one point an hour: the
// share of each hour the sites were UP, and the minutes DOWN in each hour. The
// hour now going is drawn apart (hollow dot, lighter bar) because only the
// minutes gone by count. An hour that has not begun is a gap, never zero.
export function PastReportsHourCharts({ points, stacked = false }: PastReportsHourChartsProps) {
  const first = points[0]?.at ?? 0
  const last = points[points.length - 1]?.at ?? first
  const ticks = timeAxisTicks(first, last)
  const withFigures = points.filter((p) => p.availabilityPct !== null).length
  const data = points.map((p) => ({
    ...p,
    availabilityDone: p.inProgress ? null : p.availabilityPct,
    availabilityNow: p.inProgress ? p.availabilityPct : null,
  }))
  const hasNow = points.some((p) => p.inProgress && p.availabilityPct !== null)

  const xAxis = (
    <XAxis
      dataKey="at"
      ticks={ticks}
      tickFormatter={timeAxisLabel}
      axisLine={false}
      tickLine={false}
      tick={AXIS_TICK}
    />
  )

  return (
    <div className={`grid grid-cols-1 gap-4 ${stacked ? '' : 'xl:grid-cols-2'}`}>
      <section
        className="min-w-0 rounded-lg border border-border bg-surface p-4"
        aria-label="Availability each hour"
      >
        <h3 className="text-sm font-semibold text-text">Availability each hour</h3>
        <div
          role="img"
          aria-label={`Line chart of availability for ${points.length} hours; ${withFigures} have a figure. The hour-by-hour grid below shows the same hours.`}
        >
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid horizontal vertical={false} stroke="var(--color-border)" />
              {xAxis}
              <YAxis
                domain={[0, 100]}
                tickFormatter={(value: number) => `${value}%`}
                axisLine={false}
                tickLine={false}
                width={40}
                tick={AXIS_TICK}
              />
              <Tooltip content={<HourTooltip unit="pct" />} />
              <Line
                dataKey="availabilityDone"
                stroke={AVAILABILITY_COLOR}
                strokeWidth={2}
                dot={{ r: 2.5 }}
                connectNulls={false}
                isAnimationActive={false}
              />
              <Line
                dataKey="availabilityNow"
                strokeWidth={0}
                stroke={AVAILABILITY_COLOR}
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
        <p className="mt-2 text-xs text-text-muted">
          {hasNow && 'Hollow dot: the hour now going, counted only up to this minute. '}A break in
          the line is an hour that has not begun, or has no figure. It is not zero.
        </p>
      </section>

      <section
        className="min-w-0 rounded-lg border border-border bg-surface p-4"
        aria-label="Minutes down each hour"
      >
        <h3 className="text-sm font-semibold text-text">Minutes DOWN each hour</h3>
        <div
          role="img"
          aria-label={`Bar chart of the minutes DOWN in each of ${points.length} hours.`}
          className="mt-2"
        >
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid horizontal vertical={false} stroke="var(--color-border)" />
              {xAxis}
              <YAxis
                allowDecimals={false}
                axisLine={false}
                tickLine={false}
                width={40}
                tick={AXIS_TICK}
              />
              <Tooltip content={<HourTooltip unit="min" />} />
              <Bar dataKey="downMinutes" isAnimationActive={false} stroke={DOWN_COLOR}>
                {points.map((point) => (
                  <Cell
                    key={point.at}
                    fill={DOWN_COLOR}
                    fillOpacity={point.inProgress ? 0.45 : 1}
                    strokeDasharray={point.inProgress ? '4 2' : undefined}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <p className="mt-2 text-xs text-text-muted">
          A light bar with a dashed edge is the hour now going.
        </p>
      </section>
    </div>
  )
}
