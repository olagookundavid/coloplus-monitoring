import type { RegistryDay, RegistryOutage } from '../types'
import { componentLabel, shiftDate } from './registryDisplay'

// Helpers for the Past reports box on the Uptime Registry: which days a range
// covers, and the per-day figures a chart or a table needs. Everything is in
// Lagos days (no daylight saving). Today is included as a day still going: it
// is labelled as in progress everywhere and kept apart from the closed days.

/** The registry answers for at most this many days in one request. */
export const MAX_RANGE_DAYS = 92

const MINUTES_PER_DAY = 1440
const WAT_OFFSET = '+01:00'

export type RangePreset =
  'today' | 'yesterday' | 'last7' | 'last30' | 'thisMonth' | 'lastMonth' | 'custom'

export const RANGE_PRESET_LABELS: Record<RangePreset, string> = {
  today: 'Today, in progress',
  yesterday: 'Yesterday',
  last7: 'Last 7 days (to today)',
  last30: 'Last 30 days (to today)',
  thisMonth: 'This month (to today)',
  lastMonth: 'Last month',
  custom: 'Custom',
}

export const RANGE_PRESETS: RangePreset[] = [
  'today',
  'yesterday',
  'last7',
  'last30',
  'thisMonth',
  'lastMonth',
  'custom',
]

export interface DateRange {
  from: string
  to: string
}

export interface ResolvedRange {
  /** The days to ask for; null when there is nothing to show yet. */
  range: DateRange | null
  /** Said in plain words when the range was cut down to fit. */
  notice?: string
  /** Said in plain words when the range cannot be used as typed. */
  error?: string
}

/** Days from `from` to `to`, both counted. */
export function daysInRange(range: DateRange): number {
  const ms =
    new Date(`${range.to}T12:00:00${WAT_OFFSET}`).getTime() -
    new Date(`${range.from}T12:00:00${WAT_OFFSET}`).getTime()
  return Math.round(ms / 86_400_000) + 1
}

/** Every date from `from` to `to`, oldest first. */
export function datesInRange(range: DateRange): string[] {
  const count = Math.max(0, daysInRange(range))
  return Array.from({ length: count }, (_, i) => shiftDate(range.from, i))
}

export function resolveRange(
  preset: RangePreset,
  custom: { from: string; to: string },
  today: string
): ResolvedRange {
  const yesterday = shiftDate(today, -1)
  if (preset === 'today') return { range: { from: today, to: today } }
  if (preset === 'yesterday') return { range: { from: yesterday, to: yesterday } }
  if (preset === 'last7') return { range: { from: shiftDate(today, -6), to: today } }
  if (preset === 'last30') return { range: { from: shiftDate(today, -29), to: today } }
  if (preset === 'thisMonth') return { range: { from: `${today.slice(0, 7)}-01`, to: today } }
  if (preset === 'lastMonth') {
    const to = shiftDate(`${today.slice(0, 7)}-01`, -1)
    return { range: { from: `${to.slice(0, 7)}-01`, to } }
  }

  // Custom: both dates, the first not after the last, no later than today, and
  // no more than the registry will answer for.
  if (!custom.from || !custom.to) {
    return { range: null, notice: 'Pick the first and the last day to see them.' }
  }
  if (custom.from > custom.to) {
    return { range: null, error: 'The first day is after the last day.' }
  }
  if (custom.from > today) {
    return { range: null, error: 'Those days have not started. Pick days up to today.' }
  }
  let { from, to } = custom
  const notices: string[] = []
  if (to > today) {
    to = today
    notices.push('The range ends today.')
  }
  if (daysInRange({ from, to }) > MAX_RANGE_DAYS) {
    from = shiftDate(to, -(MAX_RANGE_DAYS - 1))
    notices.push(
      `Showing the latest ${MAX_RANGE_DAYS} days of that range; that is the most shown at once.`
    )
  }
  return { range: { from, to }, notice: notices.length > 0 ? notices.join(' ') : undefined }
}

/** Today is the one day still going: its figures are live and not final. */
export function isInProgress(date: string, today: string): boolean {
  return date >= today
}

/** Minutes of Lagos time that have passed on `today`, at least 1, so a day's
    weight is never zero. */
export function minutesElapsedToday(today: string, nowMs: number): number {
  const start = new Date(`${today}T00:00:00${WAT_OFFSET}`).getTime()
  return Math.min(MINUTES_PER_DAY, Math.max(1, Math.round((nowMs - start) / 60_000)))
}

/** The availability over several days of one site, weighted by the minutes each
    day covers (a whole day is 1440, today only what has passed), so a short day
    never counts as much as a long one. Null when no day has a figure. */
export function weightedAvailability(
  days: RegistryDay[],
  today: string,
  nowMs: number
): number | null {
  let weighted = 0
  let minutes = 0
  for (const day of days) {
    const pct = day.totals?.availabilityPercent
    if (pct === null || pct === undefined) continue
    const window = isInProgress(day.date, today)
      ? minutesElapsedToday(today, nowMs)
      : MINUTES_PER_DAY
    weighted += pct * window
    minutes += window
  }
  return minutes === 0 ? null : weighted / minutes
}

export interface RestoreFigures {
  /** Outages that have ended. */
  restored: number
  /** Outages still going. */
  open: number
  /** The mean time to restore the ones that have ended; null when none has. */
  meanMinutes: number | null
}

/** The outages in a list as restored, still open, and the mean time to restore.
    An outage still going is counted as open and is left out of the mean until it
    ends. */
export function restoreFigures(outages: RegistryOutage[]): RestoreFigures {
  const ended = outages.filter((outage) => outage.restoredAt && outage.durationMinutes !== null)
  const total = ended.reduce((sum, outage) => sum + (outage.durationMinutes ?? 0), 0)
  return {
    restored: ended.length,
    open: outages.length - ended.length,
    meanMinutes: ended.length === 0 ? null : total / ended.length,
  }
}

/** Minutes the generator ran on one day, from the day's own segments. Null
    when the response carries no generator track (a customer's, or no entries). */
export function generatorMinutesOnDay(day: RegistryDay): number | null {
  const segments = day.segments.filter((segment) => segment.track === 'generator')
  if (segments.length === 0) return null
  const dayStart = new Date(`${day.date}T00:00:00${WAT_OFFSET}`).getTime()
  const dayEnd = dayStart + MINUTES_PER_DAY * 60_000
  let total = 0
  for (const segment of segments) {
    if (segment.value !== 'running') continue
    const start = Math.max(new Date(segment.from).getTime(), dayStart)
    const end = Math.min(segment.to ? new Date(segment.to).getTime() : dayEnd, dayEnd)
    if (end > start) total += (end - start) / 60_000
  }
  return Math.round(total)
}

export interface CauseRow {
  /** What the outage is filed under: the fault, or its component when none is given. */
  label: string
  outages: number
  /** Minutes of the outages that have ended; an outage still going is counted
      in `outages` only. */
  minutes: number
}

/** Outages grouped by cause, largest total first. The fault is the label the
    response carries (everyone sees it); with none, the component. */
export function causeBreakdown(outages: RegistryOutage[]): CauseRow[] {
  const rows = new Map<string, CauseRow>()
  for (const outage of outages) {
    const component = outage.reason ? componentLabel(outage.reason.component) : ''
    const label = outage.reason?.label || component || 'Cause not recorded'
    const row = rows.get(label) ?? { label, outages: 0, minutes: 0 }
    row.outages += 1
    row.minutes += outage.durationMinutes ?? 0
    rows.set(label, row)
  }
  return [...rows.values()].sort((a, b) => b.minutes - a.minutes || b.outages - a.outages)
}

/** One hour of voltage on the chart. `volts` is null for an hour with no reading,
    which stays a gap in the line. */
export interface VoltagePoint {
  /** The start of the hour, as epoch milliseconds. */
  at: number
  volts: number | null
  /** Why there is no reading: no supply in an hour with downtime, otherwise none yet. */
  missing?: 'no supply' | 'no reading'
}

/** Every hour of the given days, oldest first, with its reading or why it has none. */
export function voltagePoints(days: RegistryDay[]): VoltagePoint[] {
  const points: VoltagePoint[] = []
  for (const day of [...days].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    for (let hour = 0; hour < 24; hour += 1) {
      const entry = day.hours.find((h) => h.hour === hour)
      const at = new Date(
        `${day.date}T${String(hour).padStart(2, '0')}:00:00${WAT_OFFSET}`
      ).getTime()
      if (entry?.volts !== undefined && entry.volts !== null) {
        points.push({ at, volts: entry.volts })
      } else {
        points.push({
          at,
          volts: null,
          missing:
            entry && entry.status !== 'up' && entry.status !== 'pending_confirmation'
              ? 'no supply'
              : 'no reading',
        })
      }
    }
  }
  return points
}

/** The lowest, average and highest reading of one day; null when it has none. */
export function voltageStats(day: RegistryDay): { min: number; avg: number; max: number } | null {
  const values = day.hours.flatMap((h) =>
    h.volts !== undefined && h.volts !== null ? [h.volts] : []
  )
  if (values.length === 0) return null
  return {
    min: Math.min(...values),
    avg: values.reduce((a, b) => a + b, 0) / values.length,
    max: Math.max(...values),
  }
}

/** A range this short is drawn hour by hour, not day by day. */
export const MAX_HOURLY_DAYS = 2

/** The longest run of days that is also drawn as an hour-by-day grid, and offered as an hourly file. */
export const MAX_HOUR_GRID_DAYS = 31

/** One hour on the charts of a short range. Null values are a gap, never zero. */
export interface HourPoint {
  /** Start of the hour, in milliseconds. */
  at: number
  /** Share of the hour the sites were UP; null when it has not begun or has no figure. */
  availabilityPct: number | null
  downMinutes: number | null
  /** The hour now going: only the minutes gone by count. */
  inProgress?: boolean
}

/** Every hour of one site's days, oldest first, from the hours its days carry. */
export function hourPoints(days: RegistryDay[], nowMs: number): HourPoint[] {
  const points: HourPoint[] = []
  for (const day of [...days].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    for (let hour = 0; hour < 24; hour += 1) {
      const at = new Date(
        `${day.date}T${String(hour).padStart(2, '0')}:00:00${WAT_OFFSET}`
      ).getTime()
      const entry = day.hours.find((h) => h.hour === hour)
      const window = Math.min(60, Math.floor((nowMs - at) / 60_000))
      if (!entry || !entry.status || window <= 0) {
        points.push({ at, availabilityPct: null, downMinutes: null })
        continue
      }
      points.push({
        at,
        availabilityPct: (100 * (window - entry.downMinutes)) / window,
        downMinutes: entry.downMinutes,
        inProgress: window < 60,
      })
    }
  }
  return points
}

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
// Lagos is UTC+1 all year, so its midnights are whole days after the epoch, less an hour.
const LAGOS_OFFSET_MS = HOUR_MS

export function isLagosMidnight(at: number): boolean {
  return (at + LAGOS_OFFSET_MS) % DAY_MS === 0
}

/** Axis ticks on whole Lagos hours (up to two days) or on midnights (longer), so
    each label is a different moment and a date is never repeated. */
export function timeAxisTicks(first: number, last: number): number[] {
  const span = last - first
  const step =
    span <= DAY_MS
      ? 3 * HOUR_MS
      : span <= 2 * DAY_MS
        ? 6 * HOUR_MS
        : Math.max(1, Math.ceil(span / DAY_MS / 8)) * DAY_MS
  const base = step >= DAY_MS ? DAY_MS : step
  const start = Math.ceil((first + LAGOS_OFFSET_MS) / base) * base - LAGOS_OFFSET_MS
  const ticks: number[] = []
  for (let t = start; t <= last; t += step) ticks.push(t)
  return ticks
}

/** "06:00" for an hour, the date for midnight. */
export function timeAxisLabel(at: number): string {
  if (isLagosMidnight(at)) {
    return new Date(at).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      timeZone: 'Africa/Lagos',
    })
  }
  return new Date(at).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Africa/Lagos',
  })
}
