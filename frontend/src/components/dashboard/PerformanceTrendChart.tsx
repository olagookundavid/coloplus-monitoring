import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

import type { PortfolioTrendPoint, PortfolioTrendQueryParams } from '../../types'

export interface PerformanceTrendChartProps {
  points: PortfolioTrendPoint[]
  /** Defaults to 'day' -- widens the x-axis tick label for a week/month bucket. */
  grain?: NonNullable<PortfolioTrendQueryParams['grain']>
}

// One solid line for availability, in the primary token.
const AVAILABILITY_COLOR = 'var(--color-primary-600)'

interface TrendChartRow {
  date: string
  availabilityPct: number | null
}

// Dates arrive as plain YYYY-MM-DD with no time/zone component (unlike a
// timestamp). A bare "YYYY-MM-DD" string parses as UTC midnight, which can
// render as the previous day in a timezone behind UTC -- appending a
// zone-less time parses it as local midnight instead, so the day never shifts.
function formatDateTick(
  date: string,
  grain: NonNullable<PortfolioTrendQueryParams['grain']> = 'day'
): string {
  const d = new Date(`${date}T00:00:00`)
  if (grain === 'month') {
    return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
  }
  const dayLabel = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  return grain === 'week' ? `W/o ${dayLabel}` : dayLabel
}

function formatPct(value: number | null): string {
  return value == null ? '—' : `${value.toFixed(2)}%`
}

interface TrendTooltipPayloadEntry {
  dataKey: string
  name?: string
  value: number | null
  color?: string
}

interface TrendTooltipProps {
  active?: boolean
  label?: string
  payload?: TrendTooltipPayloadEntry[]
  grain: NonNullable<PortfolioTrendQueryParams['grain']>
}

function TrendTooltip({ active, label, payload, grain }: TrendTooltipProps) {
  if (!active || !payload || payload.length === 0 || !label) return null
  return (
    <div className="rounded-lg border border-border bg-surface p-3 text-sm shadow-lg">
      <p className="mb-1.5 font-medium text-text">{formatDateTick(label, grain)}</p>
      <div className="flex flex-col gap-1">
        {payload.map((entry) => (
          <p key={entry.dataKey} className="flex items-center gap-2">
            <span
              className="h-0.5 w-3 shrink-0 rounded"
              style={{ backgroundColor: entry.color }}
              aria-hidden="true"
            />
            <span className="font-semibold text-text">{formatPct(entry.value)}</span>
            <span className="text-text-muted">{entry.name}</span>
          </p>
        ))}
      </div>
    </div>
  )
}

export function PerformanceTrendChart({ points, grain = 'day' }: PerformanceTrendChartProps) {
  const data: TrendChartRow[] = points.map((p) => ({
    date: p.date,
    availabilityPct: p.summary.reportedAvailabilityPct,
  }))

  return (
    <div>
      <ResponsiveContainer width="100%" height={240}>
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid horizontal vertical={false} stroke="var(--color-border)" strokeWidth={1} />
          <XAxis
            dataKey="date"
            tickFormatter={(date: string) => formatDateTick(date, grain)}
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 12, fill: 'var(--color-text-muted)' }}
          />
          <YAxis
            domain={[0, 100]}
            tickFormatter={(value: number) => `${value}%`}
            axisLine={false}
            tickLine={false}
            width={40}
            tick={{ fontSize: 12, fill: 'var(--color-text-muted)' }}
          />
          <Tooltip content={<TrendTooltip grain={grain} />} />
          <Line
            dataKey="availabilityPct"
            name="Availability"
            stroke={AVAILABILITY_COLOR}
            strokeWidth={2}
            dot={{ r: 3 }}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
