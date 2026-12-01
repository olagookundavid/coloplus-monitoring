import { Link } from 'react-router-dom'
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

import { ROUTES } from '../../constants'
import { useSiteOperations } from '../../hooks'
import type { RegistryDay } from '../../types'
import { voltagePoints, type VoltagePoint } from '../../utils'

export interface VoltageChartProps {
  siteId: string
  /** The days in view, with their hours. Nothing more is asked for: the
      readings are already in them. */
  days: RegistryDay[]
  /** Whoever may change the range is offered a link to do it. */
  canSetRange: boolean
  /** Opens the site's Settings tab, when the chart is inside the site panel. */
  onSetRange?: () => void
}

const LINE_COLOR = 'var(--color-primary-600)'
const BAND_COLOR = 'var(--color-primary-100)'
const AXIS_TICK = { fontSize: 12, fill: 'var(--color-text-muted)' }

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
// Lagos is UTC+1 all year, so its midnights are whole days after the epoch, less an hour.
const LAGOS_OFFSET_MS = HOUR_MS

function isMidnight(at: number): boolean {
  return (at + LAGOS_OFFSET_MS) % DAY_MS === 0
}

// Ticks on whole hours (up to two days) or on midnights (longer), so each label
// is a different moment and never the same date twice.
function axisTicks(first: number, last: number): number[] {
  const span = last - first
  const step =
    span <= DAY_MS
      ? 3 * HOUR_MS
      : span <= 2 * DAY_MS
        ? 6 * HOUR_MS
        : Math.max(1, Math.ceil(span / DAY_MS / 8)) * DAY_MS
  const base = step >= DAY_MS ? DAY_MS : step
  // Align to Lagos hours: shift to local time, round up, shift back.
  const start = Math.ceil((first + LAGOS_OFFSET_MS) / base) * base - LAGOS_OFFSET_MS
  const ticks: number[] = []
  for (let t = start; t <= last; t += step) ticks.push(t)
  return ticks
}

function axisLabel(at: number): string {
  const hour = new Date(at).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Africa/Lagos',
  })
  const day = new Date(at).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Africa/Lagos',
  })
  return isMidnight(at) ? day : hour
}

function hourLabel(at: number): string {
  return new Date(at).toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Africa/Lagos',
  })
}

function VoltageTooltip({
  active,
  payload,
}: {
  active?: boolean
  payload?: { payload: VoltagePoint }[]
}) {
  const point = payload?.[0]?.payload
  if (!active || !point) return null
  return (
    <div className="rounded-lg border border-border bg-surface p-3 text-sm shadow-lg">
      <p className="font-medium text-text">{hourLabel(point.at)}</p>
      <p className="text-text-muted">
        {point.volts === null ? (point.missing ?? 'no reading') : `${point.volts.toFixed(1)} V`}
      </p>
    </div>
  )
}

// Staff only: the site's hourly voltage across the days in view, as a line, with
// the site's allowed range as a light band. An hour with no reading (no supply,
// or none yet) is a break in the line, never a drop to zero. The caller decides
// who may see it; customers are never given the readings.
export function VoltageChart({ siteId, days, canSetRange, onSetRange }: VoltageChartProps) {
  const operationsQuery = useSiteOperations(siteId)
  const points = voltagePoints(days)
  const readings = points.filter((p) => p.volts !== null)
  const ops = operationsQuery.data
  const range =
    ops && ops.voltageMin !== null && ops.voltageMax !== null
      ? { min: ops.voltageMin, max: ops.voltageMax }
      : null

  const setRange = canSetRange ? (
    onSetRange ? (
      <button
        type="button"
        onClick={onSetRange}
        className="min-h-11 cursor-pointer font-medium text-primary-700 underline"
      >
        Set the range
      </button>
    ) : (
      <Link
        to={`${ROUTES.UPTIME_REGISTRY}/${siteId}?tab=settings`}
        className="inline-flex min-h-11 items-center font-medium text-primary-700 underline"
      >
        Set the range
      </Link>
    )
  ) : null

  if (readings.length === 0) {
    const noRange = operationsQuery.isSuccess && range === null
    return (
      <section className="flex flex-col gap-2" aria-label="Voltage">
        <h3 className="text-sm font-semibold text-text">Voltage</h3>
        <div className="flex flex-col items-start gap-1 rounded-lg border border-dashed border-border p-4 text-sm text-text-muted">
          <p>
            {noRange
              ? 'No voltage range set for this site.'
              : 'No voltage readings for these days yet.'}
          </p>
          {noRange && setRange}
        </div>
      </section>
    )
  }

  const values = readings.map((p) => p.volts as number)
  const low = Math.floor(Math.min(...values, range?.min ?? Infinity) - 5)
  const high = Math.ceil(Math.max(...values, range?.max ?? -Infinity) + 5)
  const first = points[0]?.at ?? 0
  const last = points[points.length - 1]?.at ?? first

  return (
    <section className="flex flex-col gap-2" aria-label="Voltage">
      <h3 className="text-sm font-semibold text-text">Voltage</h3>
      <p className="text-sm text-text-muted">
        One reading an hour, in Lagos time.
        {range && ` The shaded band is the site's range, ${range.min} to ${range.max} V.`} A break
        in the line is an hour with no supply, or no reading yet.
      </p>
      <div
        className="rounded-lg border border-border bg-surface p-3"
        role="img"
        aria-label={`Line chart of the hourly voltage, ${readings.length} readings, from ${Math.min(...values).toFixed(1)} to ${Math.max(...values).toFixed(1)} volts.`}
      >
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid horizontal vertical={false} stroke="var(--color-border)" />
            {range && (
              <ReferenceArea y1={range.min} y2={range.max} fill={BAND_COLOR} fillOpacity={0.6} />
            )}
            <XAxis
              dataKey="at"
              type="number"
              scale="time"
              domain={[first, last]}
              ticks={axisTicks(first, last)}
              tickFormatter={axisLabel}
              axisLine={false}
              tickLine={false}
              tick={AXIS_TICK}
            />
            <YAxis
              domain={[low, high]}
              allowDecimals={false}
              tickFormatter={(value: number) => `${value}`}
              axisLine={false}
              tickLine={false}
              width={40}
              tick={AXIS_TICK}
            />
            <Tooltip content={<VoltageTooltip />} />
            <Line
              dataKey="volts"
              name="Voltage"
              stroke={LINE_COLOR}
              strokeWidth={2}
              dot={false}
              connectNulls={false}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
        <p className="mt-1 text-center text-xs text-text-muted">
          Volts, by hour. Dates mark midnight.
        </p>
      </div>
    </section>
  )
}
