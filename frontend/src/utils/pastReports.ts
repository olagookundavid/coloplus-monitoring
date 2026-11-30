import type { RegistryDay, RegistryOutage } from '../types'
import { componentLabel, shiftDate } from './registryDisplay'

// Helpers for the Past reports box on the Uptime Registry: which days a range
// covers, and the per-day figures a chart or a table needs. Everything is in
// Lagos days (no daylight saving), and only finished days are ever asked for.

/** The registry answers for at most this many days in one request. */
export const MAX_RANGE_DAYS = 92

const MINUTES_PER_DAY = 1440
const WAT_OFFSET = '+01:00'

export type RangePreset = 'last7' | 'last30' | 'thisMonth' | 'lastMonth' | 'custom'

export const RANGE_PRESET_LABELS: Record<RangePreset, string> = {
  last7: 'Last 7 days',
  last30: 'Last 30 days',
  thisMonth: 'This month',
  lastMonth: 'Last month',
  custom: 'Custom',
}

export const RANGE_PRESETS: RangePreset[] = ['last7', 'last30', 'thisMonth', 'lastMonth', 'custom']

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
  if (preset === 'last7') return { range: { from: shiftDate(yesterday, -6), to: yesterday } }
  if (preset === 'last30') return { range: { from: shiftDate(yesterday, -29), to: yesterday } }
  if (preset === 'thisMonth') {
    const from = `${today.slice(0, 7)}-01`
    if (from > yesterday) {
      return { range: null, notice: 'No day has finished yet this month. Check back tomorrow.' }
    }
    return { range: { from, to: yesterday } }
  }
  if (preset === 'lastMonth') {
    const to = shiftDate(`${today.slice(0, 7)}-01`, -1)
    return { range: { from: `${to.slice(0, 7)}-01`, to } }
  }

  // Custom: both dates, the first not after the last, finished days only, and
  // no more than the registry will answer for.
  if (!custom.from || !custom.to) {
    return { range: null, notice: 'Pick the first and the last day to see them.' }
  }
  if (custom.from > custom.to) {
    return { range: null, error: 'The first day is after the last day.' }
  }
  if (custom.from > yesterday) {
    return { range: null, error: 'Those days have not finished. Pick days up to yesterday.' }
  }
  let { from, to } = custom
  const notices: string[] = []
  if (to > yesterday) {
    to = yesterday
    notices.push('Today is still going, so the range ends yesterday.')
  }
  if (daysInRange({ from, to }) > MAX_RANGE_DAYS) {
    from = shiftDate(to, -(MAX_RANGE_DAYS - 1))
    notices.push(
      `Showing the latest ${MAX_RANGE_DAYS} days of that range; that is the most shown at once.`
    )
  }
  return { range: { from, to }, notice: notices.length > 0 ? notices.join(' ') : undefined }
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
  /** What the outage is filed under: the fault for staff, the component for a customer. */
  label: string
  outages: number
  /** Minutes of the outages that have ended; an outage still going is counted
      in `outages` only. */
  minutes: number
}

/** Outages grouped by cause, largest total first. */
export function causeBreakdown(outages: RegistryOutage[], staffView: boolean): CauseRow[] {
  const rows = new Map<string, CauseRow>()
  for (const outage of outages) {
    const component = outage.reason ? componentLabel(outage.reason.component) : ''
    const label =
      (staffView ? outage.reason?.label : component) || component || 'Cause not recorded'
    const row = rows.get(label) ?? { label, outages: 0, minutes: 0 }
    row.outages += 1
    row.minutes += outage.durationMinutes ?? 0
    rows.set(label, row)
  }
  return [...rows.values()].sort((a, b) => b.minutes - a.minutes || b.outages - a.outages)
}

/** The mean time to restore, over outages that have ended. Null when none has. */
export function meanRestoreMinutes(outages: RegistryOutage[]): number | null {
  const ended = outages.filter((outage) => outage.restoredAt && outage.durationMinutes !== null)
  if (ended.length === 0) return null
  const total = ended.reduce((sum, outage) => sum + (outage.durationMinutes ?? 0), 0)
  return total / ended.length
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
