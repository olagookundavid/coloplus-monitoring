import type { ReportSource } from '../../types'
import { StatusBadge } from '../ui'

export interface ReportSourceBadgeProps {
  /** Absent on an old response: nothing is shown rather than a guess. */
  source?: ReportSource
  className?: string
}

// Where a report's periods came from (decision 077): drafted from the uptime
// registry (teal) or typed by hand (grey). Shown wherever a report appears.
export function ReportSourceBadge({ source, className = '' }: ReportSourceBadgeProps) {
  if (!source) return null
  if (source === 'registry') {
    return (
      <span
        className={`inline-flex items-center whitespace-nowrap rounded-full bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary-700 ${className}`}
      >
        From registry
      </span>
    )
  }
  return <StatusBadge label="Entered by hand" tone="neutral" className={className} />
}
