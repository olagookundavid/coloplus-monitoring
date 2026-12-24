import { useMemo, useState } from 'react'
import {
  ArrowTrendingUpIcon,
  BoltIcon,
  ChartBarIcon,
  SignalIcon,
} from '@heroicons/react/24/outline'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

import { usePowerBreakdown } from '../../hooks'
import { AuthApiError } from '../../services'
import type { BreakdownEvery, PowerBreakdownLine, RegistryPower } from '../../types'
import {
  DAY_MS,
  breakdownLineLabel,
  dayStartMs,
  formatTimeWAT,
  readingEveryPhrase,
  type ReportPeriod,
} from '../../utils'
import { SkeletonChartRow } from '../skeletons'
import { AlertBanner, ChartFullscreen, ChoiceGroup } from '../ui'
import { StatCard } from './StatCard'

export interface SitePowerTrendProps {
  siteId: string
  period: ReportPeriod
  /** YYYY-MM-DD, the period's first day. */
  from: string
  /** YYYY-MM-DD, the period's last day already begun (never after today). */
  to: string
  /** The last day of the whole period, which can be after today. */
  periodEnd: string
  /** The site's latest reading, from the board: shown while the period includes today. */
  latest?: RegistryPower | null
  includesToday: boolean
}

type Metric = 'kw' | 'amps' | 'kwh'

const METRICS: { value: Metric; label: string }[] = [
  { value: 'kw', label: 'Power (kW)' },
  { value: 'amps', label: 'Current (A)' },
  { value: 'kwh', label: 'Energy (kWh)' },
]

// A grouping as long as the whole period gives one point, which is no chart.
const TOO_COARSE: Record<ReportPeriod, BreakdownEvery[]> = {
  day: ['1d', '1w', '1mo'],
  week: ['1w', '1mo'],
  month: ['1mo'],
}

const SHORT_EVERY: Record<BreakdownEvery, string> = {
  '15m': '15 min',
  '1h': '1 hour',
  '1d': '1 day',
  '1w': '1 week',
  '1mo': '1 month',
}

const EVERY_MINUTES: Record<BreakdownEvery, number> = {
  '15m': 15,
  '1h': 60,
  '1d': 1440,
  '1w': 10080,
  '1mo': 43200,
}

const AVG_COLOR = 'var(--color-primary-700)'
const MAX_COLOR = 'var(--color-warning-500)'
const AXIS_TICK = { fontSize: 12, fill: 'var(--color-text-muted)' }

interface Point {
  t: number
  label: string
  avg: number | null
  max: number | null
  kwh: number | null
  complete: boolean
}

function toPoints(lines: PowerBreakdownLine[], every: BreakdownEvery, metric: Metric): Point[] {
  return lines.map((line) => ({
    t: Date.parse(line.from),
    label: breakdownLineLabel(line.from, line.to, every),
    avg: metric === 'amps' ? line.avgAmps : line.avgKw,
    max: metric === 'amps' ? line.maxAmps : line.maxKw,
    kwh: line.kwh,
    complete: line.complete,
  }))
}

function ticksFor(period: ReportPeriod, from: string, periodEnd: string): number[] {
  const start = dayStartMs(from)
  const end = dayStartMs(periodEnd) + DAY_MS
  const step = period === 'day' ? 3 * 3_600_000 : period === 'week' ? DAY_MS : 7 * DAY_MS
  const ticks: number[] = []
  for (let t = start; t <= end; t += step) ticks.push(t)
  return ticks
}

function tickLabel(period: ReportPeriod) {
  return (t: number) => {
    const date = new Date(t)
    if (period === 'day') {
      return date.toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: 'Africa/Lagos',
      })
    }
    return date.toLocaleDateString('en-GB', {
      weekday: period === 'week' ? 'short' : undefined,
      day: 'numeric',
      month: 'short',
      timeZone: 'Africa/Lagos',
    })
  }
}

function fmt(value: number | null | undefined, digits = 2): string {
  return value === null || value === undefined ? '—' : value.toFixed(digits)
}

function PointTooltip({
  active,
  payload,
  metric,
}: {
  active?: boolean
  payload?: { payload: Point }[]
  metric: Metric
}) {
  const point = payload?.[0]?.payload
  if (!active || !point) return null
  const unit = metric === 'amps' ? 'A' : 'kW'
  return (
    <div className="rounded-lg border border-border bg-surface p-3 text-sm shadow-lg">
      <p className="font-medium text-text">{point.label}</p>
      {metric === 'kwh' ? (
        <p className="text-text-muted">
          {point.kwh === null ? 'No readings' : `${point.kwh.toFixed(3)} kWh`}
        </p>
      ) : point.avg === null ? (
        <p className="text-text-muted">No readings (the site was down, or this is still to come)</p>
      ) : (
        <p className="text-text-muted">
          Average {fmt(point.avg)} {unit} · highest {fmt(point.max)} {unit}
        </p>
      )}
    </div>
  )
}

function TrendChart({
  points,
  metric,
  period,
  from,
  periodEnd,
  showMax,
}: {
  points: Point[]
  metric: Metric
  showMax: boolean
  period: ReportPeriod
  from: string
  periodEnd: string
}) {
  const domain: [number, number] = [dayStartMs(from), dayStartMs(periodEnd) + DAY_MS]
  const ticks = ticksFor(period, from, periodEnd)
  const xAxis = (
    <XAxis
      dataKey="t"
      type="number"
      scale="time"
      domain={domain}
      ticks={ticks}
      tickFormatter={tickLabel(period)}
      tick={AXIS_TICK}
      axisLine={false}
      tickLine={false}
      minTickGap={8}
    />
  )
  if (metric === 'kwh') {
    return (
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid horizontal vertical={false} stroke="var(--color-border)" />
          {xAxis}
          <YAxis tick={AXIS_TICK} width={48} axisLine={false} tickLine={false} />
          <Tooltip content={<PointTooltip metric={metric} />} />
          <Bar dataKey="kwh" name="Energy (kWh)" fill={AVG_COLOR} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    )
  }
  const unit = metric === 'amps' ? 'A' : 'kW'
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid horizontal vertical={false} stroke="var(--color-border)" />
        {xAxis}
        <YAxis tick={AXIS_TICK} width={48} axisLine={false} tickLine={false} />
        <Tooltip content={<PointTooltip metric={metric} />} />
        <Legend
          verticalAlign="top"
          height={28}
          iconType="plainline"
          wrapperStyle={{ fontSize: 12 }}
        />
        {showMax && (
          <Line
            type="monotone"
            dataKey="max"
            name={`Highest (${unit})`}
            stroke={MAX_COLOR}
            strokeWidth={1.5}
            dot={false}
            connectNulls={false}
            isAnimationActive={false}
          />
        )}
        <Line
          type="monotone"
          dataKey="avg"
          name={`Average (${unit})`}
          stroke={AVG_COLOR}
          strokeWidth={2}
          dot={false}
          connectNulls={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  )
}

// The site's power and current over the report's period, grouped every 15
// minutes, every hour or every day as the person picks (the same kW readings
// as the Power tab, DECISIONS 107). A stretch with no readings (the site was
// down, or it is still to come) is a gap in the line, never a zero.
export function SitePowerTrend({
  siteId,
  period,
  from,
  to,
  periodEnd,
  latest,
  includesToday,
}: SitePowerTrendProps) {
  const [chosen, setChosen] = useState<BreakdownEvery | undefined>(undefined)
  const [metric, setMetric] = useState<Metric>('kw')

  // A choice that no longer fits the period (a day picked after "every day" in
  // a week) goes back to the server's own pick.
  const every = chosen && TOO_COARSE[period].includes(chosen) ? undefined : chosen
  const query = usePowerBreakdown(siteId, from, to, every)
  const breakdown = query.data
  const rangeDays = Math.round((dayStartMs(to) - dayStartMs(from)) / DAY_MS) + 1
  const choices = (breakdown?.options ?? []).filter(
    (option) =>
      option.available && rangeDays <= option.maxDays && !TOO_COARSE[period].includes(option.every)
  )
  const shownEvery = breakdown?.every
  const points = useMemo(
    () => (breakdown ? toPoints(breakdown.lines, breakdown.every, metric) : []),
    [breakdown, metric]
  )
  const total = breakdown?.total
  // A point that stands for one reading has no separate highest value.
  const showMax = Boolean(
    breakdown && EVERY_MINUTES[breakdown.every] > breakdown.readingIntervalMinutes
  )
  const hasReadings = (total?.readings ?? 0) > 0

  return (
    <section className="flex flex-col gap-4" aria-label="Power and current">
      <div className="flex flex-col gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-text">Power and current</h3>
          <p className="text-sm text-text-muted">
            {breakdown
              ? `Readings are made ${readingEveryPhrase(breakdown.readingIntervalMinutes)}. `
              : ''}
            A gap in the line is time with no reading: the site was down, or it is still to come.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {choices.length > 1 && (
            <ChoiceGroup
              aria-label="Group the readings"
              options={choices.map((option) => ({
                value: option.every,
                label: SHORT_EVERY[option.every],
              }))}
              value={shownEvery}
              onChange={setChosen}
            />
          )}
          <ChoiceGroup
            aria-label="What to chart"
            options={METRICS}
            value={metric}
            onChange={setMetric}
          />
        </div>
      </div>

      {query.isLoading ? (
        <SkeletonChartRow />
      ) : query.isError || !breakdown || !total ? (
        <AlertBanner
          tone="warning"
          title="Could not load the power readings."
          description={
            query.error instanceof AuthApiError ? query.error.message : 'Try again in a moment.'
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {includesToday && (
              <StatCard
                label="Latest reading"
                icon={SignalIcon}
                value={
                  latest && latest.kw !== null
                    ? `${fmt(latest.kw)} kW · ${fmt(latest.amps)} A`
                    : latest
                      ? 'No supply'
                      : '—'
                }
                caption={latest ? `Reading of ${formatTimeWAT(latest.at)} WAT` : 'No reading yet'}
              />
            )}
            <StatCard
              label="Energy"
              icon={BoltIcon}
              value={hasReadings ? `${fmt(total.kwh, 2)} kWh` : '—'}
              caption={total.complete ? 'For the whole period' : 'So far, not a finished figure'}
            />
            <StatCard
              label="Power"
              icon={ChartBarIcon}
              value={hasReadings ? `${fmt(total.avgKw)} / ${fmt(total.maxKw)} kW` : '—'}
              caption="Average / highest"
            />
            <StatCard
              label="Current"
              icon={ArrowTrendingUpIcon}
              value={hasReadings ? `${fmt(total.avgAmps)} / ${fmt(total.maxAmps)} A` : '—'}
              caption="Average / highest"
            />
          </div>

          {!hasReadings ? (
            <div className="rounded-lg border border-dashed border-border p-4 text-sm text-text-muted">
              No power readings in this period. Readings start once the site is live with its kW
              ranges set.
            </div>
          ) : (
            <div className="min-w-0 rounded-lg border border-border bg-surface p-4">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-text">
                  {METRICS.find((m) => m.value === metric)?.label}
                  {shownEvery && (
                    <span className="font-normal text-text-muted">
                      {' · '}
                      {breakdown.options.find((o) => o.every === shownEvery)?.label.toLowerCase()}
                    </span>
                  )}
                </h4>
                <ChartFullscreen title={METRICS.find((m) => m.value === metric)?.label ?? 'Power'}>
                  <TrendChart
                    points={points}
                    metric={metric}
                    period={period}
                    from={from}
                    periodEnd={periodEnd}
                    showMax={showMax}
                  />
                </ChartFullscreen>
              </div>
              <div className="mt-2 h-64 w-full min-w-0">
                <TrendChart
                  points={points}
                  metric={metric}
                  period={period}
                  from={from}
                  periodEnd={periodEnd}
                  showMax={showMax}
                />
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
