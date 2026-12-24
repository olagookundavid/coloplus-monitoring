import { useMemo, useState } from 'react'
import {
  ArrowTrendingUpIcon,
  BoltIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
} from '@heroicons/react/24/outline'
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

import { usePowerDay } from '../../hooks'
import type { PowerReading } from '../../types'
import {
  formatDayHeading,
  powerChartPoints,
  type PowerChartPoint,
  readingEveryPhrase,
  readingKindWord,
  shiftDate,
  watToday,
} from '../../utils'
import { SkeletonStatCards } from '../skeletons'
import { AlertBanner, Button, DataTable, IconButton, Input, type Column } from '../ui'
import { StatCard } from './StatCard'

export interface SitePowerDayProps {
  siteId: string
  /** Whoever may set the ranges is offered a way to do it when there are no readings. */
  onSetRanges?: () => void
}

const NO_READINGS: PowerReading[] = []
const LINE_COLOR = 'var(--color-primary-600)'
const AXIS_TICK = { fontSize: 12, fill: 'var(--color-text-muted)' }

function clock(iso: string | number): string {
  return new Date(iso).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Africa/Lagos',
  })
}

function PowerTooltip({
  active,
  payload,
}: {
  active?: boolean
  payload?: { payload: PowerChartPoint }[]
}) {
  const reading = payload?.[0]?.payload.reading
  if (!active || !reading) return null
  return (
    <div className="rounded-lg border border-border bg-surface p-3 text-sm shadow-lg">
      <p className="font-medium text-text">{clock(reading.at)}</p>
      <p className="text-text-muted">
        {reading.kw.toFixed(2)} kW · {reading.amps.toFixed(2)} A
      </p>
    </div>
  )
}

// One local day of a site's kW readings (DECISIONS 101, 102): the day's energy and
// highest current, the line through the readings, and every reading with its amps
// and energy. How often a reading is made is the system's setting, so nothing here
// assumes a spacing: it reads it from the response. A day that is still going, or
// has readings missing, is said to be so and never presented as a finished day.
export function SitePowerDay({ siteId, onSetRanges }: SitePowerDayProps) {
  const today = watToday()
  const [date, setDate] = useState(today)
  const query = usePowerDay(siteId, date)
  const day = query.data
  const readings = day?.readings ?? NO_READINGS
  const interval = day?.summary.intervalMinutes ?? 15
  const daily = interval >= 1440
  const hasReadings = readings.length > 0
  const points = useMemo(() => powerChartPoints(readings), [readings])

  const columns = useMemo<Column<PowerReading>[]>(
    () => [
      {
        header: 'Time (Lagos)',
        accessor: (r) => r.at,
        cell: (r) => (
          <span className="text-sm font-medium text-text">
            {daily ? formatDayHeading(date) : clock(r.at)}
          </span>
        ),
      },
      {
        header: 'Part of the day',
        accessor: (r) => r.period,
        cell: (r) => <span className="text-sm text-text">{r.periodLabel}</span>,
      },
      {
        header: 'kW',
        accessor: (r) => r.kw,
        align: 'right',
        cell: (r) => <span className="text-sm text-text">{r.kw.toFixed(2)}</span>,
      },
      {
        header: 'Amps',
        accessor: (r) => r.amps,
        align: 'right',
        cell: (r) => <span className="text-sm text-text">{r.amps.toFixed(2)}</span>,
      },
      {
        header: 'Energy (kWh)',
        accessor: (r) => r.kwh,
        align: 'right',
        cell: (r) => (
          <div>
            <span className="text-sm text-text">{r.kwh.toFixed(3)}</span>
            {r.upMinutes < r.intervalMinutes && (
              <p className="mt-0.5 text-xs text-text-muted">
                {r.upMinutes} of {r.intervalMinutes} min up
              </p>
            )}
          </div>
        ),
      },
    ],
    [daily, date]
  )

  const isToday = date === today
  const missing = day ? day.summary.readings < day.summary.expectedReadings : false

  return (
    <section className="flex flex-col gap-4" aria-label="Power readings">
      <div className="flex flex-col gap-1">
        <h3 className="text-base font-semibold text-text">Power</h3>
        <p className="text-sm text-text-muted">
          kW the site drew, with the current and energy worked out from each reading. A reading is
          made {readingEveryPhrase(interval)}. Times are Lagos time.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <IconButton
          icon={ChevronLeftIcon}
          label="Previous day"
          variant="secondary"
          onClick={() => setDate((current) => shiftDate(current, -1))}
        />
        <div className="min-w-0 flex-1 sm:max-w-56 sm:flex-none">
          <Input
            type="date"
            aria-label="Day"
            value={date}
            max={today}
            onChange={(event) => event.target.value && setDate(event.target.value)}
          />
        </div>
        <IconButton
          icon={ChevronRightIcon}
          label="Next day"
          variant="secondary"
          disabled={isToday}
          onClick={() => setDate((current) => shiftDate(current, 1))}
        />
        {!isToday && (
          <Button variant="outline" onClick={() => setDate(today)}>
            Today
          </Button>
        )}
      </div>

      {query.isLoading ? (
        <SkeletonStatCards count={3} />
      ) : query.isError || !day ? (
        <AlertBanner
          tone="warning"
          title="Could not load the power readings."
          description="Try again in a moment."
        />
      ) : (
        <>
          {!day.summary.complete && (
            <AlertBanner
              tone="info"
              title="This is not a finished day"
              description={
                isToday
                  ? missing
                    ? `Today is still going, and some readings so far are missing (${day.summary.readings} of ${day.summary.expectedReadings}). The figures below are what has been read so far.`
                    : 'Today is still going. The figures below are what has been read so far.'
                  : missing
                    ? `Some readings are missing (${day.summary.readings} of ${day.summary.expectedReadings}), so the total is not a finished figure.`
                    : 'Some readings for this day were made at a different interval, or do not cover all the time the site was up, so the total is not a finished figure.'
              }
            />
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <StatCard
              label="Energy"
              icon={BoltIcon}
              value={hasReadings ? `${day.summary.totalKwh.toFixed(3)} kWh` : '—'}
              caption="The readings' own energy added up"
            />
            <StatCard
              label="Highest current"
              icon={ArrowTrendingUpIcon}
              value={hasReadings ? `${day.summary.maxAmps.toFixed(2)} A` : '—'}
              caption={
                daily ? "The day's average, from one reading" : 'The highest reading of the day'
              }
            />
            <StatCard
              label="Readings"
              icon={ClockIcon}
              value={`${day.summary.readings} of ${day.summary.expectedReadings}`}
              caption={
                isToday
                  ? `${readingKindWord(interval)} slots finished so far that the site was up for`
                  : `${readingKindWord(interval)} readings the site was up for`
              }
            />
          </div>

          {!hasReadings ? (
            <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-border p-4 text-sm text-text-muted">
              <p>
                No readings for this day. Readings start once the site is live with all five kW
                ranges set, and none are made for time the site was down.
              </p>
              {onSetRanges && (
                <Button variant="outline" onClick={onSetRanges}>
                  Open the kW ranges
                </Button>
              )}
            </div>
          ) : (
            <>
              {daily ? (
                <p className="text-sm text-text-muted">
                  The system is set to one reading a day: the average of the day's hours, so there
                  is no line to draw.
                </p>
              ) : (
                <div className="h-56 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                      <XAxis
                        dataKey="t"
                        type="number"
                        scale="time"
                        domain={['dataMin', 'dataMax']}
                        tickFormatter={(t: number) => clock(t)}
                        tick={AXIS_TICK}
                        minTickGap={32}
                      />
                      <YAxis
                        tick={AXIS_TICK}
                        width={44}
                        domain={['auto', 'auto']}
                        tickFormatter={(v: number) => v.toFixed(1)}
                        label={{
                          value: 'kW',
                          angle: -90,
                          position: 'insideLeft',
                          fill: 'var(--color-text-muted)',
                          fontSize: 12,
                        }}
                      />
                      <Tooltip content={<PowerTooltip />} />
                      <Line
                        type="monotone"
                        dataKey="kw"
                        stroke={LINE_COLOR}
                        strokeWidth={2}
                        dot={readings.length <= 24}
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}

              <DataTable
                data={readings}
                columns={columns}
                getRowId={(r) => r.at}
                searchable={false}
                compact
                pageSize={12}
                emptyMessage="No readings for this day."
              />
            </>
          )}
        </>
      )}
    </section>
  )
}
