import { Link } from 'react-router-dom'
import { CalendarDaysIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'

import { registrySitePath } from '../../constants'
import type { AboutOutage } from '../../types'
import { formatDateTimeWAT, formatDayHeading, watToday } from '../../utils'

export interface RequestAboutProps {
  siteId: string
  /** The days a dispute covers. */
  periodFrom?: string
  periodTo?: string
  /** The day a ticket asks about. */
  aboutDate?: string
  outage?: AboutOutage
}

// Where a dispute or a question came from: the outage or the day in the
// registry, with a link back to it. Nothing is shown when the request is about
// something else (a report, or the site as a whole).
export function RequestAbout({
  siteId,
  periodFrom,
  periodTo,
  aboutDate,
  outage,
}: RequestAboutProps) {
  const first = aboutDate ?? periodFrom
  const last = aboutDate ?? periodTo
  if (!outage && !first) return null

  const linkDay = outage ? watToday(new Date(outage.startedAt)) : first
  const days =
    first && last && first !== last
      ? `${formatDayHeading(first)} to ${formatDayHeading(last)}`
      : first
        ? formatDayHeading(first)
        : ''

  return (
    <div className="rounded-lg border border-border bg-surface-subtle p-3 text-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">About</p>
      {outage && (
        <p className="mt-1 flex items-start gap-2 text-text">
          <ExclamationTriangleIcon
            className="mt-0.5 h-4 w-4 shrink-0 text-text-muted"
            aria-hidden="true"
          />
          <span>
            Outage {outage.ref}: went down {formatDateTimeWAT(outage.startedAt)},{' '}
            {outage.restoredAt ? `restored ${formatDateTimeWAT(outage.restoredAt)}` : 'still down'}
          </span>
        </p>
      )}
      {days && (
        <p className="mt-1 flex items-start gap-2 text-text">
          <CalendarDaysIcon
            className="mt-0.5 h-4 w-4 shrink-0 text-text-muted"
            aria-hidden="true"
          />
          <span>{days}</span>
        </p>
      )}
      {linkDay && (
        <Link
          to={`${registrySitePath(siteId)}?day=${linkDay}`}
          className="mt-2 inline-block font-medium text-primary-700 underline"
        >
          See {outage ? 'that day' : 'it'} in the Uptime Registry
        </Link>
      )}
    </div>
  )
}
