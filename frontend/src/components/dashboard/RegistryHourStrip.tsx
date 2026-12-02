import type { RegistryHour, RegistrySegment, RegistryTrack } from '../../types'
import { hourPieces, trackWord, type HourPiece } from '../../utils'

export type RegistryStripTrack = RegistryTrack | 'voltage'

export interface RegistryHourStripProps {
  /** YYYY-MM-DD, WAT. */
  date: string
  track: RegistryStripTrack
  segments: RegistrySegment[]
  hours: RegistryHour[]
  /** Print the hour above each cell. One strip per day does this; the others
      line up under it. */
  showHours?: boolean
  /** The current time, for a segment that is still running. */
  nowMs: number
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour)

function pad(hour: number): string {
  return String(hour).padStart(2, '0')
}

function pieceClass(track: RegistryTrack, value: string): string {
  if (track === 'status') {
    if (value === 'pending_confirmation') return 'bg-warning-soft text-warning-700'
    return value === 'down' ? 'bg-danger-50 text-danger-600' : 'bg-primary-soft text-primary-700'
  }
  if (track === 'generator') {
    return value === 'running'
      ? 'bg-warning-soft text-warning-700'
      : 'bg-surface-subtle text-text-muted'
  }
  return value === 'on' ? 'bg-primary-soft text-primary-700' : 'bg-danger-50 text-danger-600'
}

// When a response carries only the per-hour summary (the customer view has no
// segments), the status track is drawn from it: a mixed hour is split by the
// reported down minutes, never invented.
function fallbackStatusPieces(hour: RegistryHour | undefined): HourPiece[] {
  if (!hour) return []
  if (hour.status === 'mixed') {
    const down = Math.min(59, Math.max(1, hour.downMinutes))
    return [
      { value: 'up', minutes: 60 - down, assumed: false, fromMs: 0, toMs: 0 },
      { value: 'down', minutes: down, assumed: false, fromMs: 0, toMs: 0 },
    ]
  }
  return [{ value: hour.status, minutes: 60, assumed: false, fromMs: 0, toMs: 0 }]
}

function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Lagos',
  })
}

// 24 hourly cells for one day and one track. The status track says UP or DOWN
// in words on every cell; a cell where the status changed is split at the real
// minute. "—" means no reading or nothing recorded, never zero. Eight cells a
// row on a phone and twelve from 640px, so the words always fit.
export function RegistryHourStrip({
  date,
  track,
  segments,
  hours,
  showHours = false,
  nowMs,
}: RegistryHourStripProps) {
  return (
    <div className="grid grid-cols-8 gap-1 sm:grid-cols-12">
      {HOURS.map((hour) => {
        const entry = hours.find((h) => h.hour === hour)

        if (track === 'voltage') {
          const volts = entry?.volts
          // An hour with downtime has no supply; an hour outside the data has no reading.
          const label =
            volts !== undefined && volts !== null
              ? `${pad(hour)}:00: ${volts.toFixed(1)} V`
              : entry && entry.status !== 'up' && entry.status !== 'pending_confirmation'
                ? `${pad(hour)}:00: no supply`
                : `${pad(hour)}:00: no reading`
          return (
            <div key={hour} className="flex min-w-0 flex-col gap-0.5">
              {showHours && (
                <span className="text-center text-xs text-text-muted">{pad(hour)}</span>
              )}
              <div
                role="img"
                aria-label={label}
                title={label}
                className="flex h-9 items-center justify-center rounded bg-surface-subtle text-xs font-medium text-text-muted"
              >
                {volts === undefined || volts === null ? '—' : volts.toFixed(1)}
              </div>
            </div>
          )
        }

        let pieces = hourPieces(date, hour, segments, track, nowMs)
        if (pieces.length === 0 && track === 'status') pieces = fallbackStatusPieces(entry)
        const dominant = pieces.reduce<HourPiece | null>(
          (best, piece) => (best === null || piece.minutes > best.minutes ? piece : best),
          null
        )
        const label =
          pieces.length === 0
            ? `${pad(hour)}:00: nothing recorded`
            : `${pad(hour)}:00: ${pieces
                .map((piece) => {
                  const word = trackWord(track, piece.value)
                  const from = piece.fromMs > 0 ? ` from ${clockTime(piece.fromMs)}` : ''
                  return `${word}${pieces.length > 1 ? from : ''}`
                })
                .join(', then ')}`

        return (
          <div key={hour} className="flex min-w-0 flex-col gap-0.5">
            {showHours && <span className="text-center text-xs text-text-muted">{pad(hour)}</span>}
            <div
              role="img"
              aria-label={label}
              title={label}
              className="relative flex h-9 overflow-hidden rounded bg-surface-subtle"
            >
              {pieces.map((piece, index) => (
                <span
                  key={index}
                  className={`h-full ${pieceClass(track, piece.value)}`}
                  style={{ flexGrow: piece.minutes, flexBasis: 0 }}
                />
              ))}
              <span
                className={`absolute inset-0 flex items-center justify-center text-xs font-bold ${
                  dominant ? pieceTextClass(track, dominant) : 'text-text-muted'
                }`}
              >
                {dominant ? trackWord(track, dominant.value) : '—'}
              </span>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function pieceTextClass(track: RegistryTrack, piece: HourPiece): string {
  return pieceClass(track, piece.value)
    .split(' ')
    .filter((c) => c.startsWith('text-'))
    .join(' ')
}
