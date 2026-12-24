import type { CSSProperties } from 'react'

import type { RegistryDay, RegistryStatus } from '../../types'
import {
  DAY_MS,
  dayStartMs,
  daySpans,
  dayTrackSpans,
  formatMinutesTotal,
  formatMinutesWords,
  formatPercent,
  statusWord,
  timelineClock,
  trackWord,
  watToday,
  type TimelineSpan,
} from '../../utils'
import { Button } from '../ui'

const FILL: Record<RegistryStatus, string> = {
  up: 'bg-primary-600 text-white',
  down: 'bg-danger-600 text-white',
  pending_confirmation: 'bg-warning-500 text-warning-700',
}

const DOT: Record<RegistryStatus, string> = {
  up: 'bg-primary-600',
  down: 'bg-danger-600',
  pending_confirmation: 'bg-warning-500',
}

// The rest of a day that has not happened yet: light stripes, never a colour
// that could be read as UP or DOWN.
const LATER: CSSProperties = {
  backgroundImage:
    'repeating-linear-gradient(135deg, var(--color-border) 0 4px, transparent 4px 8px)',
}

const SHORT_WORD: Record<RegistryStatus, string> = {
  up: 'UP',
  down: 'DOWN',
  pending_confirmation: 'PENDING',
}

function pct(ms: number): string {
  return `${(ms / DAY_MS) * 100}%`
}

function spanMinutes(span: { fromMs: number; toMs: number }): number {
  return Math.round((span.toMs - span.fromMs) / 60_000)
}

/** "UP 00:00 to 12:00, then DOWN 12:00 to 12:30 ..." for a screen reader. */
function spokenDay(spans: TimelineSpan[], dayStart: number): string {
  if (spans.length === 0) return 'Nothing on record for this day'
  return spans
    .map(
      (span) =>
        `${statusWord(span.value)} ${timelineClock(span.fromMs, dayStart)} to ${timelineClock(span.toMs, dayStart)}`
    )
    .join(', then ')
}

export interface TimelineBarProps {
  spans: TimelineSpan[]
  /** YYYY-MM-DD (Lagos). */
  date: string
  nowMs: number
  /** lg: the day view's bar, with the status written on wide stretches. sm: a
      row of the week or month view, or the board. */
  size?: 'lg' | 'sm' | 'xs'
}

// One day from midnight to midnight as a bar: each stretch of the status in
// its colour (and its word, where it fits), the part of today still to come
// striped, and a line at the current time.
export function TimelineBar({ spans, date, nowMs, size = 'sm' }: TimelineBarProps) {
  const dayStart = dayStartMs(date)
  const dayEnd = dayStart + DAY_MS
  const isToday = nowMs >= dayStart && nowMs < dayEnd
  const isFuture = nowMs < dayStart
  const height = size === 'lg' ? 'h-11' : size === 'sm' ? 'h-6' : 'h-3'
  const shown = Math.min(Math.max(nowMs, dayStart), dayEnd)

  return (
    <div
      role="img"
      aria-label={isFuture ? 'This day has not started yet' : spokenDay(spans, dayStart)}
      className={`relative w-full overflow-hidden rounded ${height} ${spans.length === 0 && !isFuture ? 'bg-surface-subtle' : 'bg-surface'}`}
    >
      {spans.map((span) => {
        const width = span.toMs - span.fromMs
        return (
          <span
            key={`${span.fromMs}-${span.value}`}
            className={`absolute inset-y-0 flex items-center justify-center overflow-hidden text-xs font-bold ${FILL[span.value]}`}
            style={{ left: pct(span.fromMs - dayStart), width: pct(width) }}
            title={`${statusWord(span.value)} ${timelineClock(span.fromMs, dayStart)} to ${timelineClock(span.toMs, dayStart)}`}
          >
            {size === 'lg' && width / DAY_MS > 0.07 ? SHORT_WORD[span.value] : null}
          </span>
        )
      })}
      {(isToday || isFuture) && (
        <span
          aria-hidden="true"
          className="absolute inset-y-0 border-l border-border"
          style={{ ...LATER, left: pct(shown - dayStart), right: 0 }}
        />
      )}
      {isToday && (
        <span
          aria-hidden="true"
          className="absolute inset-y-0 w-0.5 bg-text"
          style={{ left: pct(nowMs - dayStart) }}
        />
      )}
      {spans.length === 0 && !isFuture && !isToday && (
        <span className="absolute inset-0 flex items-center justify-center text-xs text-text-muted">
          —
        </span>
      )}
    </div>
  )
}

const TICKS = [0, 3, 6, 9, 12, 15, 18, 21, 24]

// The hours under (or over) a timeline bar. Every three hours from 640px up,
// every six on a phone so the labels never collide.
export function TimelineAxis() {
  return (
    <div className="relative h-4 w-full text-xs text-text-muted" aria-hidden="true">
      {TICKS.map((hour) => (
        <span
          key={hour}
          className={`absolute top-0 ${hour % 6 === 0 ? '' : 'hidden sm:inline'} ${
            hour === 0 ? '' : hour === 24 ? '-translate-x-full' : '-translate-x-1/2'
          }`}
          style={{ left: `${(hour / 24) * 100}%` }}
        >
          {String(hour).padStart(2, '0')}:00
        </span>
      ))}
    </div>
  )
}

export function TimelineLegend({ showLater = true }: { showLater?: boolean }) {
  const item = (dot: string, label: string, style?: CSSProperties) => (
    <span className="inline-flex items-center gap-1.5">
      <span className={`h-3 w-3 shrink-0 rounded-sm ${dot}`} style={style} aria-hidden="true" />
      {label}
    </span>
  )
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
      {item(DOT.up, 'UP')}
      {item(DOT.down, 'DOWN')}
      {item(DOT.pending_confirmation, 'PENDING CONFIRMATION (counted as UP)')}
      {showLater && item('border border-border', 'Later today, not yet', LATER)}
    </div>
  )
}

export interface DayUptimeTimelineProps {
  day: RegistryDay | undefined
  nowMs: number
  /** registry.detail: the generator and grid rows. */
  canSeeDetail: boolean
}

// One day of a site, hour by hour: the status bar from 00:00 to 24:00, the
// generator and grid under it for whoever may see them, and every stretch in
// words: when it began, when it ended, how long, and why for a DOWN.
export function DayUptimeTimeline({ day, nowMs, canSeeDetail }: DayUptimeTimelineProps) {
  if (!day) {
    return (
      <p className="rounded-lg bg-surface-subtle p-3 text-sm text-text-muted">
        Nothing on record for this day.
      </p>
    )
  }
  const dayStart = dayStartMs(day.date)
  const spans = daySpans(day, nowMs)
  const isToday = day.date === watToday(new Date(nowMs))
  const tracks = canSeeDetail
    ? (['generator', 'grid'] as const).filter((track) =>
        day.segments.some((segment) => segment.track === track)
      )
    : []

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <TimelineAxis />
        <TimelineBar spans={spans} date={day.date} nowMs={nowMs} size="lg" />
        {tracks.map((track) => {
          const pieces = dayTrackSpans(day, track, nowMs)
          return (
            <div key={track} className="mt-1 flex flex-col gap-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
                {track === 'generator' ? 'Generator' : 'Grid'}
              </p>
              <div className="relative h-3 w-full overflow-hidden rounded bg-surface-subtle">
                {pieces.map((piece) => {
                  const on =
                    track === 'generator' ? piece.value === 'running' : piece.value === 'on'
                  return (
                    <span
                      key={piece.fromMs}
                      className={`absolute inset-y-0 ${
                        track === 'generator'
                          ? on
                            ? 'bg-warning-500'
                            : 'bg-surface-subtle'
                          : on
                            ? 'bg-primary-500'
                            : 'bg-danger-600'
                      }`}
                      style={{
                        left: pct(piece.fromMs - dayStart),
                        width: pct(piece.toMs - piece.fromMs),
                      }}
                      title={`${trackWord(track, piece.value)} ${timelineClock(piece.fromMs, dayStart)} to ${timelineClock(piece.toMs, dayStart)}`}
                    />
                  )
                })}
              </div>
              <p className="text-xs text-text-muted">
                {pieces
                  .filter((piece) =>
                    track === 'generator' ? piece.value === 'running' : piece.value === 'off'
                  )
                  .map(
                    (piece) =>
                      `${track === 'generator' ? 'Running' : 'Off'} ${timelineClock(piece.fromMs, dayStart)} to ${timelineClock(piece.toMs, dayStart)}`
                  )
                  .join(' · ') || (track === 'generator' ? 'Did not run this day.' : 'On all day.')}
              </p>
            </div>
          )
        })}
      </div>
      <TimelineLegend showLater={isToday} />

      {spans.length === 0 ? (
        <p className="rounded-lg bg-surface-subtle p-3 text-sm text-text-muted">
          {day.basis === 'awaiting_approval' || day.basis === 'closing'
            ? 'This day has not closed yet. Its record appears once it closes at midnight.'
            : 'Nothing on record for this day.'}
        </p>
      ) : (
        <section aria-label="What happened, stretch by stretch">
          <h4 className="text-sm font-semibold text-text">What happened</h4>
          <ol className="mt-2 flex flex-col divide-y divide-border rounded-lg border border-border">
            {spans.map((span, index) => {
              const running = isToday && index === spans.length - 1 && span.toMs >= nowMs - 60_000
              return (
                <li
                  key={`${span.fromMs}-${span.value}`}
                  className="flex flex-col gap-1 p-3 sm:flex-row sm:items-center sm:gap-4"
                >
                  <span className="inline-flex items-center gap-2 sm:w-44 sm:shrink-0">
                    <span
                      className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[span.value]}`}
                      aria-hidden="true"
                    />
                    <span className="text-sm font-medium tabular-nums text-text">
                      {timelineClock(span.fromMs, dayStart)} to{' '}
                      {running
                        ? `now (${timelineClock(nowMs, dayStart)})`
                        : timelineClock(span.toMs, dayStart)}
                    </span>
                  </span>
                  <span className="text-sm font-bold text-text sm:w-48 sm:shrink-0">
                    {statusWord(span.value)}
                    <span className="font-normal text-text-muted">
                      {' · '}
                      {formatMinutesWords(spanMinutes(span))}
                      {running ? ' so far' : ''}
                    </span>
                  </span>
                  {span.value === 'down' && span.reason && (
                    <span className="min-w-0 break-words text-sm text-text-muted">
                      {span.reason}
                    </span>
                  )}
                  {span.value === 'pending_confirmation' && (
                    <span className="text-sm text-text-muted">Not confirmed. Counted as UP.</span>
                  )}
                </li>
              )
            })}
          </ol>
        </section>
      )}
    </div>
  )
}

export interface PeriodUptimeTimelineProps {
  /** Every day of the week or month, oldest first (YYYY-MM-DD). */
  dates: string[]
  days: RegistryDay[]
  nowMs: number
  /** Opens one day in the day view. */
  onOpenDay: (date: string) => void
}

function dayFigure(day: RegistryDay | undefined, isToday: boolean): string {
  if (!day?.totals) return isToday ? 'In progress' : '—'
  const down = day.totals.downtimeMinutes
  const text = down > 0 ? `${formatMinutesTotal(down)} down` : 'Up all day'
  return isToday ? `${text} so far` : text
}

// A week or a month, one row per day: the day's bar from midnight to midnight,
// its availability and its downtime. Today is in progress, later days are
// striped, and each day opens in the day view.
export function PeriodUptimeTimeline({ dates, days, nowMs, onOpenDay }: PeriodUptimeTimelineProps) {
  const byDate = new Map(days.map((day) => [day.date, day]))
  const today = watToday(new Date(nowMs))
  const compact = dates.length > 7

  return (
    <div className="flex flex-col gap-3">
      <div className="hidden sm:grid sm:grid-cols-[8rem_minmax(0,1fr)_9rem] sm:gap-3">
        <span />
        <TimelineAxis />
        <span />
      </div>
      <div className="sm:hidden">
        <TimelineAxis />
      </div>
      <ol className={`flex flex-col ${compact ? 'gap-1.5' : 'gap-3'}`}>
        {dates.map((date) => {
          const day = byDate.get(date)
          const isToday = date === today
          const future = date > today
          const label = new Date(`${date}T12:00:00+01:00`).toLocaleDateString('en-GB', {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
            timeZone: 'Africa/Lagos',
          })
          return (
            <li
              key={date}
              className="flex flex-col gap-1 sm:grid sm:grid-cols-[8rem_minmax(0,1fr)_9rem] sm:items-center sm:gap-3"
            >
              <div className="flex items-center justify-between gap-2 sm:contents">
                <div className="flex min-h-11 flex-col items-start justify-center sm:order-1">
                  {future ? (
                    <span className="text-sm font-medium text-text-muted">{label}</span>
                  ) : (
                    <Button
                      variant="link"
                      size="sm"
                      onClick={() => onOpenDay(date)}
                      aria-label={`Open ${label} hour by hour`}
                    >
                      {label}
                    </Button>
                  )}
                  {isToday && <span className="text-xs text-text-muted">Today, in progress</span>}
                </div>
                <span className="text-right text-xs text-text-muted sm:order-3 sm:text-sm">
                  {future ? (
                    'Not yet'
                  ) : (
                    <>
                      <span className="font-semibold text-text">
                        {day?.totals ? formatPercent(day.totals.availabilityPercent) : '—'}
                      </span>
                      <span className="block">{dayFigure(day, isToday)}</span>
                    </>
                  )}
                </span>
              </div>
              <div className="sm:order-2">
                <TimelineBar
                  spans={day ? daySpans(day, nowMs) : []}
                  date={date}
                  nowMs={nowMs}
                  size={compact ? 'xs' : 'sm'}
                />
              </div>
            </li>
          )
        })}
      </ol>
      <TimelineLegend showLater={dates.some((date) => date >= today)} />
    </div>
  )
}
