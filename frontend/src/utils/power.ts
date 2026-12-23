// Plain helpers for the kW readings (DECISIONS 101, 102). The server works out
// amps and energy; nothing here recomputes them.

import type { BreakdownEvery, PowerBreakdownOption, PowerRange, PowerReading } from '../types'

function clockOf(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Africa/Lagos',
  })
}

/** A breakdown line's own time, by its grouping: "08:00 to 09:00", "Mon 21
    Dec", "Week of 21 Dec", "December 2026". */
export function breakdownLineLabel(from: string, to: string, every: BreakdownEvery): string {
  if (every === '15m' || every === '1h') return `${clockOf(from)} to ${clockOf(to)}`
  const start = new Date(from)
  if (every === '1mo') {
    return start.toLocaleDateString('en-GB', {
      month: 'long',
      year: 'numeric',
      timeZone: 'Africa/Lagos',
    })
  }
  const dayLabel = start.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'Africa/Lagos',
  })
  return every === '1w' ? `Week of ${dayLabel}` : dayLabel
}

/** "Every 15 minutes (up to 7 days)", greyed out when not available. */
export function breakdownOptionLabel(option: PowerBreakdownOption): string {
  const days = option.maxDays === 1 ? '1 day' : `${option.maxDays} days`
  return `${option.label} (up to ${days})`
}

/** "every 15 minutes", "every hour", "once a day". */
export function readingEveryPhrase(minutes: number): string {
  if (minutes >= 1440) return 'once a day'
  if (minutes === 60) return 'every hour'
  return `every ${minutes} minutes`
}

/** "15-minute", "hourly", "daily": for a short caption beside a reading. */
export function readingKindWord(minutes: number): string {
  if (minutes >= 1440) return 'daily'
  if (minutes === 60) return 'hourly'
  return `${minutes}-minute`
}

/** "00:00 to 07:00" for a period's fixed hours. */
export function periodHours(range: Pick<PowerRange, 'startHour' | 'endHour'>): string {
  const pad = (hour: number) => String(hour === 24 ? 0 : hour).padStart(2, '0')
  return `${pad(range.startHour)}:00 to ${pad(range.endHour)}:00`
}

export interface PowerRangeFormValue {
  min: string
  max: string
}

export type PowerRangesFormValues = Record<string, PowerRangeFormValue>

/** One message per period that needs fixing (key: the period code). */
export function powerRangesErrors(
  periods: Pick<PowerRange, 'period' | 'label'>[],
  values: PowerRangesFormValues
): Record<string, string> {
  const errors: Record<string, string> = {}
  for (const { period, label } of periods) {
    const min = values[period]?.min.trim() ?? ''
    const max = values[period]?.max.trim() ?? ''
    if (min === '' || max === '') {
      errors[period] = `${label}: enter both the lowest and the highest kW.`
      continue
    }
    const lo = Number(min)
    const hi = Number(max)
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo < 0 || hi < 0) {
      errors[period] = `${label}: kW must be a number, zero or more.`
    } else if (lo > hi) {
      errors[period] = `${label}: the lowest kW cannot be more than the highest.`
    } else if (hi > 1000) {
      errors[period] = `${label}: the highest kW cannot be more than 1000.`
    }
  }
  return errors
}

/** One point on the kW line: a reading, or a break where there is none. */
export interface PowerChartPoint {
  t: number
  kw: number | null
  reading: PowerReading | null
}

/**
 * The readings as chart points, with a break wherever two readings are further
 * apart than a reading's interval. A slot the site was down for has no reading
 * (DECISIONS 101), and the line must not be drawn across it (§11: a gap stays a
 * gap, never interpolated).
 */
export function powerChartPoints(readings: PowerReading[]): PowerChartPoint[] {
  const sorted = [...readings].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const points: PowerChartPoint[] = []
  let prev: { t: number; interval: number } | null = null
  for (const reading of sorted) {
    const t = Date.parse(reading.at)
    if (prev) {
      const spacing = Math.max(prev.interval, reading.intervalMinutes) * 60_000
      if (t - prev.t > spacing) {
        points.push({ t: (prev.t + t) / 2, kw: null, reading: null })
      }
    }
    points.push({ t, kw: reading.kw, reading })
    prev = { t, interval: reading.intervalMinutes }
  }
  return points
}
