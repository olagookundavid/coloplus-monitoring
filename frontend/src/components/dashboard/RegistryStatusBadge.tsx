import type { RegistryStatus } from '../../types'

export interface RegistryStatusBadgeProps {
  status: RegistryStatus
  className?: string
}

// frontend/CLAUDE.md §11: UP and DOWN are always the word in bold capitals,
// never colour alone. Up is up and down is down; there is no softer reading.
export function RegistryStatusBadge({ status, className = '' }: RegistryStatusBadgeProps) {
  const tone = status === 'down' ? 'bg-danger-50 text-danger-600' : 'bg-primary-soft text-primary-700'
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide ${tone} ${className}`}
    >
      {status === 'down' ? 'DOWN' : 'UP'}
    </span>
  )
}
