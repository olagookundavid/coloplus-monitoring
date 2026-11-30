import { CalendarDaysIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'

import type { RequestTarget } from '../../types'
import { formatDateTimeWAT, formatDayHeading } from '../../utils'

export interface RequestTargetSummaryProps {
  target: RequestTarget
}

// What the form is about, read-only, so the customer sees that the site, the
// day or the outage came from where they clicked and does not retype it.
export function RequestTargetSummary({ target }: RequestTargetSummaryProps) {
  const { outage, date } = target
  return (
    <div className="rounded-lg border border-border bg-surface-subtle p-3 text-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">About</p>
      <p className="mt-1 font-medium text-text">{target.siteName}</p>
      {outage ? (
        <p className="mt-1 flex items-start gap-2 text-text-muted">
          <ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Outage {outage.ref}: went down {formatDateTimeWAT(outage.startedAt)},{' '}
            {outage.restoredAt ? `restored ${formatDateTimeWAT(outage.restoredAt)}` : 'still down'}
          </span>
        </p>
      ) : date ? (
        <p className="mt-1 flex items-start gap-2 text-text-muted">
          <CalendarDaysIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{formatDayHeading(date)}</span>
        </p>
      ) : null}
    </div>
  )
}
