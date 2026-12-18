import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import type { ReportBarItem } from '../../utils'

export interface ReportBarChartProps {
  items: ReportBarItem[]
  /** How the value at the end of each bar and in the tooltip reads, e.g. "42 min". */
  formatValue?: (value: number) => string
  ariaLabel: string
  color?: string
}

const AXIS_TICK = { fontSize: 12, fill: 'var(--color-text-muted)' }

interface BarTooltipPayloadEntry {
  value: number
}

function BarTooltip({
  active,
  payload,
  label,
  formatValue,
}: {
  active?: boolean
  payload?: BarTooltipPayloadEntry[]
  label?: string
  formatValue: (value: number) => string
}) {
  const point = payload?.[0]
  if (!active || !point || !label) return null
  return (
    <div className="rounded-lg border border-border bg-surface p-3 text-sm shadow-lg">
      <p className="font-medium text-text">{label}</p>
      <p className="text-text-muted">{formatValue(point.value)}</p>
    </div>
  )
}

// A ranked, horizontal bar chart -- the common form for a short list of named
// things ordered by one figure (sites by downtime, reasons by count, stages
// by count). DECISIONS 095: one of the three familiar chart forms -- line,
// bar, donut -- that carry the story instead of prose.
export function ReportBarChart({
  items,
  formatValue = (value) => String(value),
  ariaLabel,
  color = 'var(--color-danger-600)',
}: ReportBarChartProps) {
  if (items.length === 0) return null
  const height = Math.max(120, items.length * 36 + 24)
  return (
    <div
      className="rounded-lg border border-border bg-surface p-3 print:break-inside-avoid"
      role="img"
      aria-label={ariaLabel}
    >
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={items} layout="vertical" margin={{ top: 4, right: 48, bottom: 4, left: 4 }}>
          <CartesianGrid horizontal={false} stroke="var(--color-border)" />
          <XAxis type="number" hide />
          <YAxis
            dataKey="label"
            type="category"
            width={140}
            axisLine={false}
            tickLine={false}
            tick={AXIS_TICK}
          />
          <Tooltip
            content={<BarTooltip formatValue={formatValue} />}
            cursor={{ fill: 'var(--color-surface-subtle)' }}
          />
          <Bar dataKey="value" fill={color} radius={[0, 4, 4, 0]} isAnimationActive={false}>
            <LabelList
              dataKey="value"
              position="right"
              formatter={(value: unknown) => formatValue(value as number)}
              style={{ fill: 'var(--color-text-muted)', fontSize: 12 }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
