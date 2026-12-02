import type { RegistryStatus } from '../../types'
import { statusWord } from '../../utils'

export interface RegistryStatusBadgeProps {
  status: RegistryStatus
  className?: string
}

const TONE: Record<RegistryStatus, string> = {
  up: 'bg-primary-soft text-primary-700',
  down: 'bg-danger-50 text-danger-600',
  // Amber: not down, not yet known to be up. Always the words, never colour alone.
  pending_confirmation: 'bg-warning-soft text-warning-700',
}

// frontend/CLAUDE.md §11: UP and DOWN are always the word in bold capitals,
// never colour alone. Up is up and down is down; there is no softer reading. A
// pending confirmation (DECISIONS 088) is its own word, PENDING CONFIRMATION.
export function RegistryStatusBadge({ status, className = '' }: RegistryStatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide ${TONE[status]} ${className}`}
    >
      {statusWord(status)}
    </span>
  )
}
