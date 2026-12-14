export type HeatCellKind = 'up' | 'pending' | 'part' | 'down' | 'none'

// Colour is never the only signal: DOWN is solid and dark, part of an hour is a
// split cell, no record is a dotted outline.
export const HEAT_CELL_CLASS: Record<HeatCellKind, string> = {
  up: 'bg-primary-100',
  pending: 'bg-warning-soft border border-dashed border-warning-700',
  part: 'bg-[linear-gradient(135deg,var(--color-primary-100)_50%,var(--color-danger-600)_50%)]',
  down: 'bg-danger-600',
  none: 'border border-dotted border-border bg-surface-subtle',
}
