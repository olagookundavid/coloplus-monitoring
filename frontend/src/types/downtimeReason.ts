// Mirrors dto.DowntimeReasonDTO / DowntimeReasonRequest / DowntimeReasonPatch.
// DowntimeReason itself (the list shown in the Mark DOWN form) is in registry.ts.

export type DowntimeComponent = 'grid' | 'generator' | 'rectifier' | 'other'

export const DOWNTIME_COMPONENTS: DowntimeComponent[] = ['grid', 'generator', 'rectifier', 'other']

export const DOWNTIME_COMPONENT_LABELS: Record<DowntimeComponent, string> = {
  grid: 'Grid',
  generator: 'Generator',
  rectifier: 'Rectifier',
  other: 'Other',
}

export interface NewDowntimeReason {
  component: DowntimeComponent
  /** Only a generator fault has one: Mechanical or Electrical. */
  subgroup?: string
  label: string
  needsNote: boolean
  incidentCategory: string
}

export interface DowntimeReasonChange {
  code: string
  label: string
  needsNote: boolean
  active: boolean
}
