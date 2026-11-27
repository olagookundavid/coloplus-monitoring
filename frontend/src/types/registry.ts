// The Uptime Registry (backend /registry/*, /sites/:id/registry,
// /sites/:id/operations, /sites/:id/alert-recipients/:kind and
// /downtime-reasons). Field names follow the published spec contract
// (section 12). Anything a role may not see is absent or null in the
// response, so every role-dependent field is optional here and the UI renders
// on presence, never on a role name.

export type RegistryStatus = 'up' | 'down'
/** "assumed" means nobody entered anything for the stretch: it is carried
    forward and is never confirmed. */
export type RegistryStatusBasis = 'entered' | 'assumed'
export type GeneratorState = 'running' | 'stopped'
export type GridState = 'on' | 'off'
export type RegistryTrack = 'status' | 'generator' | 'grid'
export type RegistryEventState = 'active' | 'pending_approval' | 'voided' | 'rejected'

export interface RegistryReason {
  /** grid | generator | rectifier | other (from /downtime-reasons). */
  component: string
  fault: string
  label: string
  note?: string
}

export interface RegistryIncidentRef {
  id: string
  label: string
}

/** Always an estimate; staff only (absent for a customer). */
export interface RegistryFuel {
  litres: number | null
  hoursLeft: number | null
  thresholdLitres: number | null
  low: boolean
  basis: 'estimate'
}

/** Always simulated; staff only. volts is null when there was no supply. */
export interface RegistryVoltage {
  hour?: string
  volts: number | null
  simulated: true
}

export interface RegistryToday {
  downtimeMinutes: number
  outages: number
  /** Downtime divided by outages; null while the only outage is still open. */
  mttrMinutes: number | null
  availabilityPercent: number | null
  assumedMinutes: number
}

export interface RegistryBoardSite {
  siteId: string
  siteName: string
  customerSiteCode: string
  state: string
  status: RegistryStatus
  statusSince: string
  statusBasis: RegistryStatusBasis
  reason: RegistryReason | null
  incident: RegistryIncidentRef | null
  generator?: GeneratorState | null
  generatorSince?: string
  grid?: GridState | null
  fuel?: RegistryFuel | null
  voltage?: RegistryVoltage | null
  today: RegistryToday
  live: boolean
  pendingEntries: number
  canChange: boolean
}

export interface RegistryBoardSummary {
  up: number
  down: number
  /** Present only in the staff view. */
  generatorsRunning?: number
  /** Present only in the staff view. */
  lowFuel?: number
  downtimeMinutesToday: number
}

export interface AwaitingAcceptanceSite {
  siteId: string
  siteName: string
  stage: string
}

export interface RegistryBoard {
  asOf: string
  summary: RegistryBoardSummary
  sites: RegistryBoardSite[]
  awaitingAcceptance: AwaitingAcceptanceSite[]
}

export type RegistryDayBasis = 'live' | 'approved' | 'awaiting_approval'

export interface RegistrySegment {
  track: RegistryTrack
  value: string
  from: string
  /** null while the segment is still running. */
  to: string | null
  assumed: boolean
  reasonLabel?: string
  incidentId?: string
}

export interface RegistryHour {
  /** 0 to 23, WAT. */
  hour: number
  status: 'up' | 'down' | 'mixed'
  downMinutes: number
  /** undefined when the response carries no voltage (customer view). */
  volts?: number | null
}

export interface RegistryTotals {
  downtimeMinutes: number
  outages: number
  mttrMinutes: number | null
  availabilityPercent: number | null
  assumedMinutes: number
}

export type RegistryReportSource = 'registry' | 'manual'

export interface RegistryDayReport {
  id: string
  status: string
  source: RegistryReportSource
}

export interface RegistryDay {
  /** YYYY-MM-DD, WAT. */
  date: string
  basis: RegistryDayBasis
  segments: RegistrySegment[]
  hours: RegistryHour[]
  totals: RegistryTotals
  report: RegistryDayReport | null
  changedAfterApproval: boolean
}

export interface RegistryEvent {
  id: string
  track: RegistryTrack
  value: string
  occurredAt: string
  enteredAt: string
  enteredByName?: string
  reason: RegistryReason | null
  note?: string
  state: RegistryEventState
  decidedByName?: string
  voidReason?: string
  incidentId?: string
}

export interface SiteRegistry {
  days: RegistryDay[]
  events: RegistryEvent[]
}

export interface RegistryOutage {
  id: string
  label: string
  siteId?: string
  siteName?: string
  category?: string
  status: string
  startedAt: string
  restoredAt: string | null
  durationMinutes: number | null
}

export interface RegistryOutageFilter {
  from: string
  to: string
  siteId?: string
  status?: string
}

export interface DowntimeReason {
  code: string
  component: string
  label: string
  needsNote: boolean
  incidentCategory?: string
  active: boolean
}

export interface RecordRegistryEventInput {
  siteId: string
  track: RegistryTrack
  value: string
  /** ISO timestamp; left out means now. */
  occurredAt?: string
  reasonCode?: string
  note?: string
  generatorRunning?: boolean
  /** One uuid per form open, so a double tap never records twice. */
  clientKey: string
}

export interface RecordRegistryEventResult {
  state?: RegistryEventState
  incident?: RegistryIncidentRef
}

export interface SiteOperations {
  consumptionLph: number | null
  tankCapacityLitres: number | null
  fuelThresholdLitres: number | null
  voltageMin: number | null
  voltageMax: number | null
  /** YYYY-MM-DD; null means the site is not on the registry yet. */
  registryStartedOn: string | null
}

export type AlertKind = 'site_down' | 'site_up' | 'fuel_low'
export type AlertRecipientMode = 'supervisors' | 'supervisors_and_reporters' | 'selected'

export interface AlertRecipientPerson {
  id: string
  name: string
}

export interface AlertRecipients {
  mode: AlertRecipientMode
  userIds: string[]
  resolved: AlertRecipientPerson[]
  /** Staff the picker may offer, when the backend names them. */
  candidates?: AlertRecipientPerson[]
}

export const ALERT_KIND_LABELS: Record<AlertKind, string> = {
  site_down: 'Site down',
  site_up: 'Site back up',
  fuel_low: 'Low fuel',
}

export const ALERT_KINDS: AlertKind[] = ['site_down', 'site_up', 'fuel_low']

export const ALERT_MODE_LABELS: Record<AlertRecipientMode, string> = {
  supervisors: 'All supervisors on the site',
  supervisors_and_reporters: 'All supervisors and field officers on the site',
  selected: 'Chosen people',
}
