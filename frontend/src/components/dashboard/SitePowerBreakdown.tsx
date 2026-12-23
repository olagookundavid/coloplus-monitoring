import { useMemo, useState } from 'react'
import {
  ArrowDownTrayIcon,
  ArrowTrendingUpIcon,
  BoltIcon,
  ChartBarIcon,
  ClockIcon,
} from '@heroicons/react/24/outline'
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { useNow, usePermissions, usePowerBreakdown } from '../../hooks'
import { AuthApiError, downloadPowerBreakdownCsv } from '../../services'
import type { BreakdownEvery, PowerBreakdownLine, PowerBreakdownOption } from '../../types'
import {
  breakdownLineLabel,
  readingEveryPhrase,
  shiftDate,
  toast,
  watToday,
} from '../../utils'
import { SkeletonStatCards } from '../skeletons'
import { AlertBanner, Button, ChartFullscreen, DataTable, Field, Input, Select, type Column } from '../ui'
import { StatCard } from './StatCard'

export interface SitePowerBreakdownProps {
  siteId: string
}

const NO_LINES: PowerBreakdownLine[] = []
const NO_OPTIONS: PowerBreakdownOption[] = []
const KWH_COLOR = 'var(--color-primary-600)'
const AVG_AMPS_COLOR = 'var(--color-primary-500)'
const MAX_AMPS_COLOR = 'var(--color-primary-700)'
const AXIS_TICK = { fontSize: 12, fill: 'var(--color-text-muted)' }

function numberOrDash(value: number | null, digits = 2): string {
  return value === null ? '—' : value.toFixed(digits)
}

function daysInRange(from: string, to: string): number {
  const ms = new Date(`${to}T00:00:00+01:00`).getTime() - new Date(`${from}T00:00:00+01:00`).getTime()
  return Math.round(ms / 86_400_000) + 1
}

function disabledReason(option: PowerBreakdownOption, rangeDays: number): string | null {
  if (!option.available) return 'finer than readings are made'
  if (rangeDays > option.maxDays) return `needs ${option.maxDays} days or fewer`
  return null
}

interface ChartPoint {
  key: string
  label: string
  kwh: number | null
  avgAmps: number | null
  maxAmps: number | null
  complete: boolean
}

function lineChartPoints(lines: PowerBreakdownLine[], every: BreakdownEvery): ChartPoint[] {
  return lines.map((line) => ({
    key: line.from,
    label: breakdownLineLabel(line.from, line.to, every),
    kwh: line.kwh,
    avgAmps: line.avgAmps,
    maxAmps: line.maxAmps,
    complete: line.complete,
  }))
}

function EnergyTooltip({ active, payload }: { active?: boolean; payload?: { payload: ChartPoint }[] }) {
  const point = payload?.[0]?.payload
  if (!active || !point) return null
  return (
    <div className="rounded-lg border border-border bg-surface p-3 text-sm shadow-lg">
      <p className="font-medium text-text">{point.label}</p>
      <p className="text-text-muted">{point.kwh === null ? 'No readings' : `${point.kwh.toFixed(2)} kWh`}</p>
      {!point.complete && <p className="mt-1 text-xs text-text-muted">Not a finished figure yet.</p>}
    </div>
  )
}

function CurrentTooltip({ active, payload }: { active?: boolean; payload?: { payload: ChartPoint }[] }) {
  const point = payload?.[0]?.payload
  if (!active || !point) return null
  return (
    <div className="rounded-lg border border-border bg-surface p-3 text-sm shadow-lg">
      <p className="font-medium text-text">{point.label}</p>
      <p className="text-text-muted">
        {point.avgAmps === null
          ? 'No readings'
          : `avg ${point.avgAmps.toFixed(2)} A · max ${(point.maxAmps ?? point.avgAmps).toFixed(2)} A`}
      </p>
    </div>
  )
}

function EnergyChart({ points }: { points: ChartPoint[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid horizontal vertical={false} stroke="var(--color-border)" />
        <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} minTickGap={24} />
        <YAxis tick={AXIS_TICK} width={48} axisLine={false} tickLine={false} />
        <Tooltip content={<EnergyTooltip />} />
        <Bar dataKey="kwh" isAnimationActive={false}>
          {points.map((point) => (
            <Cell
              key={point.key}
              fill={KWH_COLOR}
              fillOpacity={point.complete ? 1 : 0.45}
              strokeDasharray={point.complete ? undefined : '4 2'}
              stroke={KWH_COLOR}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}

function CurrentChart({ points }: { points: ChartPoint[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid horizontal vertical={false} stroke="var(--color-border)" />
        <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} minTickGap={24} />
        <YAxis tick={AXIS_TICK} width={48} axisLine={false} tickLine={false} />
        <Tooltip content={<CurrentTooltip />} />
        <Bar dataKey="maxAmps" fill={MAX_AMPS_COLOR} isAnimationActive={false} />
        <Bar dataKey="avgAmps" fill={AVG_AMPS_COLOR} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  )
}

// A site's power consumption report (DECISIONS 107): the same kW readings as
// the day view, grouped into a person-chosen interval. A line with no
// readings is a gap, never a zero bar; one made coarser than the chosen
// grouping is left out of the figures and said so, never folded into a
// neighbour.
export function SitePowerBreakdown({ siteId }: SitePowerBreakdownProps) {
  const permissions = usePermissions()
  const nowMs = useNow()
  const today = watToday()
  const [from, setFrom] = useState(shiftDate(today, -6))
  const [to, setTo] = useState(today)
  const [every, setEvery] = useState<BreakdownEvery | undefined>(undefined)
  const [downloading, setDownloading] = useState(false)

  const query = usePowerBreakdown(siteId, from, to, every)
  const breakdown = query.data
  const options = breakdown?.options ?? NO_OPTIONS
  const lines = breakdown?.lines ?? NO_LINES
  const total = breakdown?.total
  const rangeDays = daysInRange(from, to)

  // If the chosen grouping no longer fits a range the person just widened or
  // narrowed, let the server pick again instead of sending a request that can
  // only fail. Adjusting state while rendering (not in an effect) so the
  // select never flashes a choice it is about to abandon.
  const [checkedRangeKey, setCheckedRangeKey] = useState('')
  const rangeKey = `${from}|${to}`
  if (every && rangeKey !== checkedRangeKey) {
    setCheckedRangeKey(rangeKey)
    const option = options.find((o) => o.every === every)
    if (!option || disabledReason(option, rangeDays)) setEvery(undefined)
  }

  const points = useMemo(
    () => (breakdown ? lineChartPoints(lines, breakdown.every) : []),
    [lines, breakdown]
  )

  const columns = useMemo<Column<PowerBreakdownLine>[]>(() => {
    if (!breakdown) return []
    return [
      {
        header: 'Time (Lagos)',
        accessor: (l) => l.from,
        cell: (l) => (
          <div>
            <span className="text-sm font-medium text-text">
              {breakdownLineLabel(l.from, l.to, breakdown.every)}
            </span>
            {!l.complete && (
              <p className="mt-0.5 text-xs text-text-muted">
                {new Date(l.to).getTime() > nowMs
                  ? 'Still going'
                  : `${l.readings} of ${l.expectedReadings} readings`}
              </p>
            )}
            {l.leftOutReadings > 0 && (
              <p className="mt-0.5 text-xs text-text-muted">
                {l.leftOutReadings} reading{l.leftOutReadings === 1 ? '' : 's'} left out — the system
                read less often then
              </p>
            )}
          </div>
        ),
      },
      {
        header: 'Energy (kWh)',
        accessor: (l) => l.kwh,
        align: 'right',
        cell: (l) => <span className="text-sm text-text">{numberOrDash(l.kwh, 3)}</span>,
      },
      {
        header: 'Avg kW',
        accessor: (l) => l.avgKw,
        align: 'right',
        cell: (l) => <span className="text-sm text-text">{numberOrDash(l.avgKw)}</span>,
      },
      {
        header: 'Max kW',
        accessor: (l) => l.maxKw,
        align: 'right',
        cell: (l) => <span className="text-sm text-text">{numberOrDash(l.maxKw)}</span>,
      },
      {
        header: 'Avg Amps (A)',
        accessor: (l) => l.avgAmps,
        align: 'right',
        cell: (l) => <span className="text-sm text-text">{numberOrDash(l.avgAmps)}</span>,
      },
      {
        header: 'Max Amps (A)',
        accessor: (l) => l.maxAmps,
        align: 'right',
        cell: (l) => <span className="text-sm text-text">{numberOrDash(l.maxAmps)}</span>,
      },
      {
        header: 'Readings',
        accessor: (l) => l.readings,
        align: 'right',
        cell: (l) => (
          <span className="text-sm text-text">
            {l.readings} of {l.expectedReadings}
          </span>
        ),
      },
    ]
  }, [breakdown, nowMs])

  async function download() {
    if (!breakdown) return
    setDownloading(true)
    try {
      await downloadPowerBreakdownCsv({ siteId, from, to, every: breakdown.every })
      toast.success('Power consumption report downloaded.')
    } catch (err) {
      toast.error(
        err instanceof AuthApiError ? err.message : 'Could not download the power consumption report.'
      )
    } finally {
      setDownloading(false)
    }
  }

  const hasLines = lines.length > 0
  const currentOption = breakdown ? options.find((o) => o.every === breakdown.every) : undefined
  const chartSubtitle =
    breakdown && currentOption ? `${from} to ${to} · ${currentOption.label.toLowerCase()}` : undefined

  return (
    <section className="flex flex-col gap-4" aria-label="Power consumption report">
      <div className="flex flex-col gap-1">
        <h3 className="text-base font-semibold text-text">Power consumption report</h3>
        <p className="text-sm text-text-muted">
          The same kW readings as the day view, grouped by the interval chosen below.
          {breakdown && ` Readings are made ${readingEveryPhrase(breakdown.readingIntervalMinutes)}.`}{' '}
          Times are Lagos time.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="From" htmlFor="power-breakdown-from">
          <Input
            id="power-breakdown-from"
            type="date"
            max={to}
            value={from}
            onChange={(event) => event.target.value && setFrom(event.target.value)}
          />
        </Field>
        <Field label="To" htmlFor="power-breakdown-to">
          <Input
            id="power-breakdown-to"
            type="date"
            max={today}
            value={to}
            onChange={(event) => event.target.value && setTo(event.target.value)}
          />
        </Field>
        <Field label="Grouped by" htmlFor="power-breakdown-every">
          <Select
            id="power-breakdown-every"
            value={every ?? ''}
            onChange={(event) =>
              setEvery(event.target.value ? (event.target.value as BreakdownEvery) : undefined)
            }
          >
            <option value="">Automatic (finest that fits)</option>
            {options.map((option) => {
              const reason = disabledReason(option, rangeDays)
              return (
                <option key={option.every} value={option.every} disabled={Boolean(reason)}>
                  {option.label} (up to {option.maxDays} {option.maxDays === 1 ? 'day' : 'days'})
                  {reason ? ` — ${reason}` : ''}
                </option>
              )
            })}
          </Select>
        </Field>
      </div>

      {breakdown && currentOption && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-text-muted">
            Showing <span className="font-medium text-text">{currentOption.label.toLowerCase()}</span>.
          </p>
          {permissions.can('exports.create') && (
            <Button
              variant="outline"
              size="sm"
              icon={ArrowDownTrayIcon}
              className="min-h-11"
              loading={downloading}
              onClick={download}
            >
              Download CSV
            </Button>
          )}
        </div>
      )}

      {query.isLoading ? (
        <SkeletonStatCards count={4} />
      ) : query.isError || !breakdown || !total ? (
        <AlertBanner
          tone="warning"
          title="Could not load the power consumption report."
          description={
            query.error instanceof AuthApiError ? query.error.message : 'Try again in a moment.'
          }
        />
      ) : (
        <>
          {!total.complete && (
            <AlertBanner
              tone="info"
              title="This is not a finished figure"
              description={
                new Date(total.to).getTime() > nowMs
                  ? 'The period is still going. The figures below are what has been read so far.'
                  : `Some readings are missing (${total.readings} of ${total.expectedReadings}), or were made at a different interval, so the total is not a finished figure.`
              }
            />
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Energy"
              icon={BoltIcon}
              value={hasLines ? `${numberOrDash(total.kwh, 3)} kWh` : '—'}
              caption="Every line's energy added up"
            />
            <StatCard
              label="kW"
              icon={ChartBarIcon}
              value={hasLines ? `${numberOrDash(total.avgKw)} / ${numberOrDash(total.maxKw)}` : '—'}
              caption="Average / highest"
            />
            <StatCard
              label="Current"
              icon={ArrowTrendingUpIcon}
              value={hasLines ? `${numberOrDash(total.avgAmps)} / ${numberOrDash(total.maxAmps)} A` : '—'}
              caption="Average / highest"
            />
            <StatCard
              label="Readings"
              icon={ClockIcon}
              value={`${total.readings} of ${total.expectedReadings}`}
              caption={
                total.leftOutReadings > 0
                  ? `${total.leftOutReadings} left out (read less often than this grouping)`
                  : 'Counted toward the figures above'
              }
            />
          </div>

          {!hasLines ? (
            <div className="rounded-lg border border-dashed border-border p-4 text-sm text-text-muted">
              No readings in this period.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <section
                  className="min-w-0 rounded-lg border border-border bg-surface p-4"
                  aria-label="Energy per line"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-text">Energy (kWh)</h4>
                    <ChartFullscreen title="Energy (kWh)" subtitle={chartSubtitle}>
                      <EnergyChart points={points} />
                    </ChartFullscreen>
                  </div>
                  <div className="mt-2 h-56 w-full min-w-0">
                    <EnergyChart points={points} />
                  </div>
                  <p className="mt-2 text-xs text-text-muted">
                    A light, dashed bar is not yet a finished figure. A gap is a line with no
                    readings, never zero.
                  </p>
                </section>

                <section
                  className="min-w-0 rounded-lg border border-border bg-surface p-4"
                  aria-label="Current per line"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-text">Current (A)</h4>
                    <ChartFullscreen title="Current (A)" subtitle={chartSubtitle}>
                      <CurrentChart points={points} />
                    </ChartFullscreen>
                  </div>
                  <div className="mt-2 h-56 w-full min-w-0">
                    <CurrentChart points={points} />
                  </div>
                  <p className="mt-2 text-xs text-text-muted">Darker: highest reading. Lighter: average.</p>
                </section>
              </div>

              <DataTable
                data={lines}
                columns={columns}
                getRowId={(l) => l.from}
                searchable={false}
                compact
                pageSize={12}
                emptyMessage="No readings in this period."
              />
            </>
          )}
        </>
      )}
    </section>
  )
}
