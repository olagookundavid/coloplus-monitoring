// The Uptime Registry (backend /registry/*, /sites/:id/registry,
// /sites/:id/operations, /sites/:id/alert-recipients/:kind and
// /downtime-reasons). Field names follow the published spec contract
// (section 12). Anything a role may not see is absent or null in the
// response, so every role-dependent field is optional here and the UI renders
// on presence, never on a role name.

/** pending_confirmation: a sign of an outage was seen but the site is not yet
    confirmed DOWN. It is not down, no incident is open and it counts as UP in
    every figure until it is confirmed with the cause or cleared (DECISIONS 088). */
export type RegistryStatus = 'up' | 'down' | 'pending_confirmation'
/** "assumed" means nobody entered anything for the stretch: it is carried
    forward and is never confirmed. */
export type RegistryStatusBasis = 'entered' | 'assumed'
export type GeneratorState = 'running' | 'stopped'
export type GridState = 'on' | 'off'
export type RegistryTrack = 'status' | 'generator' | 'grid'
export type RegistryEventState = 'active' | 'pending_approval' | 'voided' | 'rejected'

export interface RegistryReason {
  /** The downtime reason code; staff only (a customer gets the component alone). */
  code?: string
  /** grid | generator | rectifier | other (from /downtime-reasons). */
  component: string
  /** Mechanical or Electrical for a generator fault, otherwise empty. */
  subgroup?: string
  fault: string
  label: string
  note?: string
}

export interface RegistryIncidentRef {
  id: string
  label: string
}

/** Always an estimate; present for anyone who holds registry.detail. */
export interface RegistryFuel {
  litres: number | null
  hoursLeft: number | null
  thresholdLitres: number | null
  low: boolean
  basis: 'estimate'
}

/** Shown to anyone who holds registry.detail. volts is null when there was no supply. */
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
  /** null when nothing has been recorded: the site is simply UP. */
  statusSince: string | null
  statusBasis: RegistryStatusBasis
  reason: RegistryReason | null
  incident: RegistryIncidentRef | null
  generator?: GeneratorState | null
  generatorSince?: string
  grid?: GridState | null
  /** What is running the site now, read from the generator and grid. null when
      the registry cannot tell. Sent with registry.detail. */
  powerMode?: PowerChoice | null
  /** The modes this site can run on, from its installed power sources (set when
      the site is set up): what "Change power mode" offers. */
  powerSources?: PowerChoice[]
  fuel?: RegistryFuel | null
  voltage?: RegistryVoltage | null
  today: RegistryToday
  live: boolean
  pendingEntries: number
  canChange: boolean
  /** The pending entry to confirm while the status is pending_confirmation;
      sent only to someone who can record. */
  confirmEntryId?: string
}

export interface RegistryBoardSummary {
  up: number
  down: number
  /** Sites with an unconfirmed sign of an outage; in neither up nor down. */
  pendingConfirmation: number
  /** Present for anyone who holds registry.detail. */
  generatorsRunning?: number
  /** Present for anyone who holds registry.detail. */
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

export type RegistryDayBasis = 'live' | 'approved' | 'awaiting_approval' | 'closing'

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
  status: 'up' | 'down' | 'mixed' | 'pending_confirmation'
  downMinutes: number
  /** undefined when the response carries no voltage (customer view); null
      where there is no supply, such as an hour with downtime. */
  volts?: number | null
  /** True for every reading: they are made up, never measured. */
  simulated?: boolean
}

export interface RegistryTotals {
  downtimeMinutes: number
  outages: number
  /** Downtime of the outages that have been restored, divided by how many
      have; null while none has. */
  mttrMinutes: number | null
  availabilityPercent: number | null
  assumedMinutes: number
  /** Outages that have ended, and outages still going; absent until the
      backend sends them. */
  restoredOutages?: number
  openOutages?: number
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
  /** null for a customer's past day that has no approved report yet. */
  totals: RegistryTotals | null
  report: RegistryDayReport | null
  /** True once the day was closed by itself at midnight. Absent until the
      backend sends it. */
  closed?: boolean
  /** True for a day still going (today): its figures are live and not final. */
  partial?: boolean
  live?: boolean
  /** YYYY-MM-DD of the day an outage still running at midnight started on. */
  carriedOverFrom?: string
  /** The site was still DOWN at midnight, so the next day starts DOWN. */
  continuesNextDay?: boolean
  /** Which revision of the closed day this is; 2 or more means it was revised
      after it closed (a late entry was approved, or an entry was voided). */
  revision?: number
  revisedAt?: string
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
  /** Set on the UP half of a past outage: the id of the DOWN entered with it.
      The two are approved, rejected and voided together (DECISIONS 093). */
  pairId?: string
}

export interface SiteRegistry {
  days: RegistryDay[]
  events: RegistryEvent[]
}

export interface RegistryOutage {
  /** The incident's id. */
  id: string
  /** The incident's reference and title, for example "INC-000214 · Site down: ...". */
  label: string
  /** The reference alone, "INC-000214": all a customer is given. */
  ref?: string
  siteId?: string
  siteName?: string
  category?: string
  /** open or restored for a customer; the incident workflow status for staff. */
  status: string
  /** Staff only. */
  severity?: string
  ownerName?: string
  reason: RegistryReason | null
  startedAt: string
  restoredAt: string | null
  durationMinutes: number | null
}

export interface RegistryOutagesPage {
  outages: RegistryOutage[]
  total: number
}

export interface RegistryOutageFilter {
  from: string
  to: string
  siteId?: string
  /** Only the sites in one region. */
  region?: string
  status?: string
  limit?: number
}

// GET /registry/summary: finished days across every site the person can see,
// worked out from the registry, customer-safe (no generator, grid, fuel,
// voltage, notes or names). A day with no closed site has availabilityPercent
// null: a gap, never zero.
export interface RegistrySummaryDay {
  /** YYYY-MM-DD, Lagos. */
  date: string
  sites: number
  downtimeMinutes: number
  outages: number
  availabilityPercent: number | null
  assumedMinutes: number
  closedSites: number
  /** Sites whose day is still being closed. */
  closingSites: number
  /** True for today, still going. */
  partial?: boolean
  restoredOutages?: number
  openOutages?: number
  /** Sites that began the day with an outage carried over from the day before. */
  carriedOverSites: number
  /** Staff only. */
  generatorHours?: number
}

export interface RegistrySummaryTotals {
  availabilityPercent: number | null
  downtimeMinutes: number
  /** Each outage counted once, however many days it ran over. */
  outages: number
  mttrMinutes: number | null
  assumedMinutes: number
  sites: number
  days: number
  siteDays: number
  /** Outages that have ended, and outages still going, each counted once. */
  restoredOutages?: number
  openOutages?: number
}

export interface RegistryTopSite {
  siteId: string
  siteName: string
  region: string
  availabilityPercent: number | null
  downtimeMinutes: number
  outages: number
  siteDays: number
}

/** One hour across the sites, for a range of up to 31 days. */
export interface RegistrySummaryHour {
  /** Start of the hour, ISO. */
  at: string
  sites: number
  downtimeMinutes: number
  availabilityPercent: number | null
  /** The hour now going: only the minutes gone by are counted. */
  partial: boolean
}

export interface RegistrySummary {
  from: string
  to: string
  sitesInScope: number
  days: RegistrySummaryDay[]
  /** Empty for a range longer than 31 days. */
  hours: RegistrySummaryHour[]
  totals: RegistrySummaryTotals
  /** The sites with the most downtime first. */
  topSites: RegistryTopSite[]
  /** True when more sites exist than `limit` returned. */
  topSitesCapped: boolean
}

export interface RegistrySummaryFilter {
  from: string
  to: string
  region?: string
  siteId?: string
  /** Several sites at once (at most 50); with none, every site the person sees. */
  siteIds?: string[]
  /** How many top sites to return. */
  limit?: number
}

export interface DowntimeReason {
  code: string
  component: string
  /** Mechanical or Electrical for a generator fault, otherwise empty. */
  subgroup?: string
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
  /** True when the entry waits for a supervisor's approval. */
  pending: boolean
  /** The incident a DOWN opened or an UP restored. */
  incident?: RegistryIncidentRef
  /** The same client_key had already been recorded. */
  repeated: boolean
}

/** An outage that is already over, entered as one DOWN and one UP (DECISIONS 093). */
export interface RecordPastOutageInput {
  siteId: string
  /** ISO timestamp the site went down. */
  from: string
  /** ISO timestamp it came back; never in the future. */
  to: string
  reasonCode: string
  note?: string
  /** One uuid per form open, so a double tap never records twice. */
  clientKey: string
}

export interface RecordPastOutageResult {
  /** True when the outage waits for a supervisor; both entries are decided together. */
  pending: boolean
  /** The incident opened and restored for it; absent while it waits. */
  incident?: RegistryIncidentRef
  repeated: boolean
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

/** A power mode: the code the API takes and the words people read. */
export interface PowerChoice {
  code: string
  label: string
}

export interface ChangePowerModeInput {
  siteId: string
  mode: string
  /** ISO time; leave out for now. */
  occurredAt?: string
  note?: string
  clientKey: string
}

export interface ChangePowerModeResult {
  /** True when the change is late and waits for a supervisor. */
  pending: boolean
  /** The same client_key had already been recorded. */
  repeated: boolean
  /** What is running the site now. */
  mode: PowerChoice | null
}

export type AlertKind = 'site_down' | 'site_up' | 'fuel_low'
export type AlertRecipientMode = 'supervisors' | 'supervisors_and_reporters' | 'selected' | 'roles'

export interface AlertRecipientPerson {
  id: string
  name: string
  /** The person's role id (for example supervisor or customer), when the
      backend names it, so the list can say who each person is. */
  role?: string
  /** That role's name as it stands now. */
  roleName?: string
}

/** A role whose people can be chosen as a group for an alert. */
export interface AlertRoleChoice {
  id: string
  name: string
}

export interface AlertRecipients {
  mode: AlertRecipientMode
  userIds: string[]
  /** The roles told when mode is roles: everyone holding one who can see the site. */
  roleIds: string[]
  /** The roles that can be chosen for mode roles. */
  roleChoices: AlertRoleChoice[]
  resolved: AlertRecipientPerson[]
  /** The people assigned to the site who can be picked by name: Coloplus staff
      and the customer's people. */
  candidates: AlertRecipientPerson[]
  /** True until someone sets this site and alert, when the default applies. */
  isDefault: boolean
}

export const ALERT_KIND_LABELS: Record<AlertKind, string> = {
  site_down: 'Site down',
  site_up: 'Site back up',
  fuel_low: 'Low fuel',
}

export const ALERT_KINDS: AlertKind[] = ['site_down', 'site_up', 'fuel_low']

/** The heading of each alert's card: when the email is sent. */
export const ALERT_KIND_TITLES: Record<AlertKind, string> = {
  site_down: 'When the site goes DOWN',
  site_up: 'When it comes back UP',
  fuel_low: 'When fuel is low',
}

export const ALERT_MODE_LABELS: Record<AlertRecipientMode, string> = {
  supervisors: 'Everyone who approves entries on the site',
  supervisors_and_reporters: 'Everyone who approves or records on the site',
  selected: 'Chosen people',
  roles: 'Everyone in the chosen roles',
}
