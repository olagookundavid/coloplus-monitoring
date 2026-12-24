import type { RegistryBoardSite, RegistryDay, RegistryStatus, RegistryStatusSpan } from '../types'
import { formatTimeWAT } from './datetime'
import { formatElapsed, formatMinutesTotal, shiftDate, watToday } from './registryDisplay'

// Lagos has no daylight saving: WAT is always UTC+1.
const WAT_OFFSET = '+01:00'
export const DAY_MS = 86_400_000

/** The time span a site report covers: one day, a Monday-to-Sunday week, or a
    calendar month. */
export type ReportPeriod = 'day' | 'week' | 'month'

export const REPORT_PERIODS: { value: ReportPeriod; label: string }[] = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
]

/** One stretch of the status on a timeline, in epoch milliseconds. */
export interface TimelineSpan {
  value: RegistryStatus
  fromMs: number
  toMs: number
  /** The cause of a DOWN stretch, as the registry gives it to this person. */
  reason?: string
  incidentId?: string
}

/** Midnight (Lagos) at the start of a YYYY-MM-DD day. */
export function dayStartMs(date: string): number {
  return Date.parse(`${date}T00:00:00${WAT_OFFSET}`)
}

function asStatus(value: string): RegistryStatus {
  return value === 'down'
    ? 'down'
    : value === 'pending_confirmation'
      ? 'pending_confirmation'
      : 'up'
}

function joined(spans: TimelineSpan[]): TimelineSpan[] {
  const out: TimelineSpan[] = []
  for (const span of [...spans].sort((a, b) => a.fromMs - b.fromMs)) {
    if (span.toMs <= span.fromMs) continue
    const last = out[out.length - 1]
    // Two UP stretches side by side are one stretch to the reader; two DOWN
    // ones stay apart when their causes differ.
    if (
      last &&
      last.value === span.value &&
      span.fromMs - last.toMs < 1000 &&
      (span.value !== 'down' || last.reason === span.reason)
    ) {
      last.toMs = Math.max(last.toMs, span.toMs)
      continue
    }
    out.push({ ...span })
  }
  return out
}

/** A day's status as stretches, cut to the day and to now. Empty when the day
    has no record at all (before the registry, with no approved report). */
export function daySpans(day: RegistryDay, nowMs: number): TimelineSpan[] {
  const start = dayStartMs(day.date)
  const end = Math.min(start + DAY_MS, nowMs)
  return joined(
    day.segments
      .filter((segment) => segment.track === 'status')
      .map((segment) => ({
        value: asStatus(segment.value),
        fromMs: Math.max(Date.parse(segment.from), start),
        toMs: Math.min(segment.to ? Date.parse(segment.to) : nowMs, end),
        reason: segment.value === 'down' ? segment.reasonLabel : undefined,
        incidentId: segment.incidentId,
      }))
  )
}

/** A track other than the status (generator, grid) as stretches of one day. */
export function dayTrackSpans(
  day: RegistryDay,
  track: 'generator' | 'grid',
  nowMs: number
): { value: string; fromMs: number; toMs: number }[] {
  const start = dayStartMs(day.date)
  const end = Math.min(start + DAY_MS, nowMs)
  return day.segments
    .filter((segment) => segment.track === track)
    .map((segment) => ({
      value: segment.value,
      fromMs: Math.max(Date.parse(segment.from), start),
      toMs: Math.min(segment.to ? Date.parse(segment.to) : nowMs, end),
    }))
    .filter((span) => span.toMs > span.fromMs)
    .sort((a, b) => a.fromMs - b.fromMs)
}

/** The board's stretches of today, as timeline spans. */
export function boardTodaySpans(spans: RegistryStatusSpan[]): TimelineSpan[] {
  return joined(
    spans.map((span) => ({
      value: span.value,
      fromMs: Date.parse(span.from),
      toMs: Date.parse(span.to),
    }))
  )
}

/** "14:32" for today, "21 Dec 14:32" for an earlier day (Lagos time). */
export function clockOrDateWAT(iso: string, nowMs: number = Date.now()): string {
  const day = new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })
  if (day === watToday(new Date(nowMs))) return formatTimeWAT(iso)
  const date = new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Africa/Lagos',
  })
  return `${date} ${formatTimeWAT(iso)}`
}

/**
 * What a site's day looks like right now, in a few words. A site that is UP is
 * described by today ("Up all day today", "Back up at 12:30 · 30 min down
 * today"), never by how long ago it last changed: "up since two weeks ago"
 * reads as a record nobody looks at (owner direction, 24 December 2026). A
 * site that is DOWN or pending says since when, because that is what someone
 * has to act on.
 */
export function todayWords(site: RegistryBoardSite, nowMs: number): string {
  if (site.status !== 'up') {
    if (!site.statusSince) return ''
    return `since ${clockOrDateWAT(site.statusSince, nowMs)} · ${formatElapsed(site.statusSince, nowMs)}`
  }
  const down = site.today.downtimeMinutes
  if (down <= 0) return 'Up all day today'
  const backToday =
    site.statusSince &&
    new Date(site.statusSince).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }) ===
      watToday(new Date(nowMs))
  return backToday
    ? `Back up at ${formatTimeWAT(site.statusSince as string)} · ${formatMinutesTotal(down)} down today`
    : `${formatMinutesTotal(down)} down today`
}

function firstOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`
}

function addMonths(date: string, months: number): string {
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(5, 7)) - 1 + months
  const moved = new Date(Date.UTC(year, month, 1))
  return `${moved.getUTCFullYear()}-${String(moved.getUTCMonth() + 1).padStart(2, '0')}-01`
}

function mondayOfDate(date: string): string {
  const weekday = new Date(`${date}T12:00:00${WAT_OFFSET}`).getUTCDay()
  return shiftDate(date, -(weekday === 0 ? 6 : weekday - 1))
}

/** The first and last day a period covers, and every day in it. The last day
    can be after today (the rest of this week or month). */
export function periodRange(
  period: ReportPeriod,
  date: string
): { from: string; to: string; days: string[] } {
  let from = date
  let to = date
  if (period === 'week') {
    from = mondayOfDate(date)
    to = shiftDate(from, 6)
  } else if (period === 'month') {
    from = firstOfMonth(date)
    to = shiftDate(addMonths(from, 1), -1)
  }
  const days: string[] = []
  for (let day = from; day <= to; day = shiftDate(day, 1)) days.push(day)
  return { from, to, days }
}

/** The same period one step earlier (-1) or later (+1). */
export function shiftPeriod(period: ReportPeriod, date: string, step: -1 | 1): string {
  if (period === 'day') return shiftDate(date, step)
  if (period === 'week') return shiftDate(mondayOfDate(date), 7 * step)
  return addMonths(firstOfMonth(date), step)
}

function longDate(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(`${date}T12:00:00${WAT_OFFSET}`).toLocaleDateString('en-GB', {
    ...options,
    timeZone: 'Africa/Lagos',
  })
}

/** "Wednesday 24 December 2026", "22 to 28 December 2026", "December 2026". */
export function periodTitle(period: ReportPeriod, date: string): string {
  const { from, to } = periodRange(period, date)
  if (period === 'day') {
    return longDate(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  }
  if (period === 'month') return longDate(from, { month: 'long', year: 'numeric' })
  if (from.slice(0, 7) === to.slice(0, 7)) {
    return `${longDate(from, { day: 'numeric' })} to ${longDate(to, { day: 'numeric', month: 'long', year: 'numeric' })}`
  }
  return `${longDate(from, { day: 'numeric', month: 'short', year: 'numeric' })} to ${longDate(to, { day: 'numeric', month: 'short', year: 'numeric' })}`
}

/** "00:00", "12:30", and "24:00" for the very end of a day. */
export function timelineClock(ms: number, dayStart: number): string {
  if (ms - dayStart >= DAY_MS) return '24:00'
  return new Date(ms).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Africa/Lagos',
  })
}
