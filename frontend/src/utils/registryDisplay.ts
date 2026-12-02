import type { RegistrySegment, RegistryTrack } from '../types'

// Lagos has no daylight saving: WAT is always UTC+1. Day boundaries in the
// registry are WAT days, so hour and day maths here use that fixed offset.
const WAT_OFFSET = '+01:00'
const HOUR_MS = 3_600_000

export const COMPONENT_LABELS: Record<string, string> = {
  grid: 'Grid',
  generator: 'Generator',
  rectifier: 'Rectifier',
  other: 'Other',
}

export function componentLabel(code: string): string {
  if (!code) return ''
  return COMPONENT_LABELS[code] ?? code.charAt(0).toUpperCase() + code.slice(1).replace(/_/g, ' ')
}

/** Today's date in Lagos, YYYY-MM-DD. */
export function watToday(now: Date = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })
}

/** Moves a YYYY-MM-DD date by whole days. */
export function shiftDate(date: string, days: number): string {
  const moved = new Date(`${date}T12:00:00${WAT_OFFSET}`)
  moved.setUTCDate(moved.getUTCDate() + days)
  return moved.toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })
}

/** "Wednesday 26 Nov" */
export function formatDayHeading(date: string): string {
  return new Date(`${date}T12:00:00${WAT_OFFSET}`).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    timeZone: 'Africa/Lagos',
  })
}

/** "2 h 10 min", "12 min", "1 d 4 h": how long since an ISO time. */
export function formatElapsed(fromIso: string, toMs: number = Date.now()): string {
  const minutes = Math.max(0, Math.floor((toMs - new Date(fromIso).getTime()) / 60_000))
  return formatMinutesWords(minutes)
}

export function formatMinutesWords(totalMinutes: number): string {
  const minutes = Math.max(0, Math.round(totalMinutes))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours < 24) return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
  const days = Math.floor(hours / 24)
  const restHours = hours % 24
  return restHours === 0 ? `${days} d` : `${days} d ${restHours} h`
}

/** Totals are always shown in minutes ("130 min"), as the customer asked. */
export function formatMinutesTotal(minutes: number): string {
  return `${Math.round(minutes)} min`
}

export function formatPercent(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(1)}%`
}

/** True when the time is more than `hours` hours before now. */
export function isOlderThan(iso: string, hours: number, nowMs: number = Date.now()): boolean {
  return nowMs - new Date(iso).getTime() > hours * HOUR_MS
}

export interface HourPiece {
  value: string
  minutes: number
  assumed: boolean
  fromMs: number
  toMs: number
}

/**
 * The stretches of one track inside one WAT hour of one day, in time order.
 * A segment that is still running counts up to now, and hours still in the
 * future have no pieces, so a cell is split at the real minute and never
 * filled with a guess.
 */
export function hourPieces(
  date: string,
  hour: number,
  segments: RegistrySegment[],
  track: RegistryTrack,
  nowMs: number = Date.now()
): HourPiece[] {
  const hourStart = new Date(
    `${date}T${String(hour).padStart(2, '0')}:00:00${WAT_OFFSET}`
  ).getTime()
  const hourEnd = hourStart + HOUR_MS
  const pieces: HourPiece[] = []
  for (const segment of segments) {
    if (segment.track !== track) continue
    const start = Math.max(new Date(segment.from).getTime(), hourStart)
    const end = Math.min(segment.to ? new Date(segment.to).getTime() : nowMs, hourEnd, nowMs)
    if (end <= start) continue
    pieces.push({
      value: segment.value,
      minutes: Math.max(1, Math.round((end - start) / 60_000)),
      assumed: segment.assumed,
      fromMs: start,
      toMs: end,
    })
  }
  return pieces.sort((a, b) => a.fromMs - b.fromMs)
}

/** UP, DOWN or PENDING CONFIRMATION: a status always in words, never colour alone. */
export function statusWord(value: string): string {
  if (value === 'down') return 'DOWN'
  if (value === 'pending_confirmation') return 'PENDING CONFIRMATION'
  return 'UP'
}

/** A pending confirmation counts as UP in every figure, so one left waiting is
    the only way an outage could go unrecorded. After this many minutes it is
    highlighted on the board and in the site panel. */
export const PENDING_STALE_MINUTES = 30

export function pendingIsStale(sinceIso: string, nowMs: number): boolean {
  return nowMs - new Date(sinceIso).getTime() > PENDING_STALE_MINUTES * 60_000
}

export function trackWord(track: RegistryTrack, value: string): string {
  // A cell on the hour strip is narrow, so the short word.
  if (track === 'status') return value === 'pending_confirmation' ? 'PENDING' : statusWord(value)
  if (track === 'generator') return value === 'running' ? 'ON' : 'OFF'
  return value === 'on' ? 'ON' : 'OFF'
}

export function trackSentence(track: RegistryTrack, value: string): string {
  if (track === 'status') {
    return value === 'pending_confirmation'
      ? 'Site pending confirmation'
      : `Site ${statusWord(value)}`
  }
  if (track === 'generator') return value === 'running' ? 'Generator running' : 'Generator stopped'
  return value === 'on' ? 'Grid on' : 'Grid off'
}
