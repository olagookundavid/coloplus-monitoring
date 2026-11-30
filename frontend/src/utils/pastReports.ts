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
          missing: entry && entry.status !== 'up' ? 'no supply' : 'no reading',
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
