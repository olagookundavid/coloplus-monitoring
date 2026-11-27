import type { RegistryStatus } from '../../types'

export interface RegistryStatusBadgeProps {
  status: RegistryStatus
  /** Nobody entered anything for this stretch, so it is carried forward and
      never confirmed. Shown as "UP · assumed" with a dashed outline. */
  assumed?: boolean
  className?: string
}

// frontend/CLAUDE.md §11 and the spec: UP and DOWN are always the word in
// bold capitals, never colour alone. An assumed stretch is visibly different
// (dashed outline) so it can never read as a confirmed UP.
export function RegistryStatusBadge({
  status,
  assumed = false,
  className = '',
}: RegistryStatusBadgeProps) {
  const tone =
    status === 'down'
      ? 'bg-danger-50 text-danger-600'
      : assumed
        ? 'border border-dashed border-primary text-primary-700'
        : 'bg-primary-soft text-primary-700'
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide ${tone} ${className}`}
    >
      {status === 'down' ? 'DOWN' : assumed ? 'UP · assumed' : 'UP'}
    </span>
  )
}
