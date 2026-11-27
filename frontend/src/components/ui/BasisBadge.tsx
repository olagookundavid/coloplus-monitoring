import { StatusBadge, type StatusTone } from './StatusBadge'

// frontend/CLAUDE.md §12: every derived metric carries a Basis badge, via a
// shared primitive, never a one-off colored span. This is that primitive --
// first used by the fuel estimate (FuelPanel), generic for later reuse by
// report/formula calculations.
// "simulated" is the Uptime Registry's hourly voltage: random values inside the
// site's configured range, never a meter reading (staff only).
export type Basis = 'measured' | 'calculated' | 'estimated' | 'simulated' | 'unavailable'

export interface BasisBadgeProps {
  basis: Basis
  className?: string
}

const BASIS_LABEL: Record<Basis, string> = {
  measured: 'Measured',
  calculated: 'Calculated',
  estimated: 'Estimated',
  simulated: 'Simulated',
  unavailable: 'Unavailable',
}

const BASIS_TONE: Record<Basis, StatusTone> = {
  measured: 'success',
  calculated: 'info',
  estimated: 'warning',
  simulated: 'info',
  unavailable: 'neutral',
}

export function BasisBadge({ basis, className }: BasisBadgeProps) {
  return <StatusBadge label={BASIS_LABEL[basis]} tone={BASIS_TONE[basis]} className={className} />
}
