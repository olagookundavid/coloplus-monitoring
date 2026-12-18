import type { DonutSlice } from '../../utils'

export interface ReportDonutChartProps {
  title: string
  slices: DonutSlice[]
  /** How a slice's raw value reads, e.g. "42 min" or "3 outages". The share
      of the whole is always shown alongside it, never in place of it. */
  formatValue?: (value: number) => string
  emptyMessage?: string
}

const SIZE = 120
const STROKE = 18
const RADIUS = (SIZE - STROKE) / 2
const CIRCUMFERENCE = 2 * Math.PI * RADIUS
// A thin gap between slices, in path length, so adjacent fills never touch.
const GAP = 3

// A small, labelled donut for a composition/share question (2-4 slices),
// each slice with a direct "label -- value -- share" callout beside it
// instead of a separate legend sentence (DECISIONS 095, the mockup review:
// one of the three familiar chart forms -- line, bar, donut -- that carry
// the story instead of prose).
export function ReportDonutChart({
  title,
  slices,
  formatValue = (value) => String(value),
  emptyMessage = 'Nothing to show for this period.',
}: ReportDonutChartProps) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0)
  return (
    <section className="flex flex-col gap-2 print:break-inside-avoid" aria-label={title}>
      <h3 className="text-sm font-semibold text-text">{title}</h3>
      {total <= 0 ? (
        <p className="rounded-lg border border-dashed border-border p-4 text-sm text-text-muted">
          {emptyMessage}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-4 rounded-lg border border-border bg-surface p-4">
          <svg
            width={SIZE}
            height={SIZE}
            viewBox={`0 0 ${SIZE} ${SIZE}`}
            className="shrink-0"
            role="img"
            aria-label={`${title}: ${slices
              .map((slice) => `${slice.label} ${((100 * slice.value) / total).toFixed(0)}%`)
              .join(', ')}`}
          >
            <g transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}>
              {(() => {
                let offset = 0
                return slices.map((slice, index) => {
                  const length = (slice.value / total) * CIRCUMFERENCE
                  const dash = Math.max(0, length - GAP)
                  const circle = (
                    <circle
                      key={`${slice.label}-${index}`}
                      cx={SIZE / 2}
                      cy={SIZE / 2}
                      r={RADIUS}
                      fill="none"
                      stroke={`var(${slice.colorVar})`}
                      strokeWidth={STROKE}
                      strokeDasharray={`${dash} ${Math.max(0, CIRCUMFERENCE - dash)}`}
                      strokeDashoffset={-offset}
                      strokeLinecap="round"
                    />
                  )
                  offset += length
                  return circle
                })
              })()}
            </g>
          </svg>
          <ul className="flex min-w-0 flex-1 flex-col gap-1">
            {slices.map((slice, index) => (
              <li
                key={`${slice.label}-${index}`}
                className="grid grid-cols-[1fr_auto_3rem] items-center gap-x-2 border-b border-border/60 py-1 text-sm last:border-0"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: `var(${slice.colorVar})` }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 truncate font-medium text-text">{slice.label}</span>
                </span>
                <span className="shrink-0 text-right text-text-muted">{formatValue(slice.value)}</span>
                <span className="shrink-0 text-right text-text-muted">
                  {((100 * slice.value) / total).toFixed(0)}%
                </span>
              </li>
            ))}
            <li className="grid grid-cols-[1fr_auto_3rem] items-center gap-x-2 pt-1.5 text-sm font-semibold text-text">
              <span>Total</span>
              <span className="shrink-0 text-right">{formatValue(total)}</span>
              <span className="shrink-0 text-right">100%</span>
            </li>
          </ul>
        </div>
      )}
    </section>
  )
}
