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

/** The latest generated kW reading (DECISIONS 101, 102). kw and amps are null while
    the site is down. Shown to anyone who holds registry.detail. */
export interface RegistryPower {
  at: string
  /** How long the reading stands for: 15, 60 or 1440 (5 for the first ones made). */
  intervalMinutes: number
  period: string
  kw: number | null
  amps: number | null
  source: 'generated' | 'metered'
}

export interface RegistryToday {
  downtimeMinutes: number
  outages: number
  /** Downtime divided by outages; null while the only outage is still open. */
  mttrMinutes: number | null
  availabilityPercent: number | null
  assumedMinutes: number
}

/** One stretch of a site's status, [from, to). */
export interface RegistryStatusSpan {
  value: RegistryStatus
  from: string
  to: string
}

export interface RegistryBoardSite {
  siteId: string
  siteName: string
  tenantId: string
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
  power?: RegistryPower | null
  today: RegistryToday
  /** Today so far, from midnight (Lagos) to the board's asOf, as consecutive
      stretches of the status: the board's bar of the day. */
  todayStatus: RegistryStatusSpan[]
  live: boolean
  pendingEntries: number
  canChange: boolean
  /** The pending entry to confirm while the status is pending_confirmation;
      sent only to someone who can record. */
  confirmEntryId?: string
  /** Where the site was last checked in to (DECISIONS 106); staff only,
      absent for a site never checked in. */
  trackedUntil?: string
  /** When the next update is due: trackedUntil plus the longest acceptable
      gap. Past it, the site is overdue for a check-in. Staff only. */
  checkinDueAt?: string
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
  /** Staff only (DECISIONS 106): minutes a check-in or a reported outage
      covers, and the rest, which still read UP but nobody vouched for. */
  verifiedMinutes?: number
  unverifiedMinutes?: number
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
// power, notes or names). A day with no closed site has availabilityPercent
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

/** One of the five fixed parts of the day, with the range the site owner set. The
    names and hours are the system's; only the kW range is the owner's. */
export interface PowerRange {
  period: string
  label: string
  startHour: number
  endHour: number
  hours: number
  minKw: number | null
  maxKw: number | null
  /** Worked out by the server from the kW range; never typed in. */
  minAmps: number | null
  maxAmps: number | null
}

export interface PowerRanges {
  timezone: string
  /** True when all five ranges are set, which a site needs before it can go live. */
  complete: boolean
  /** How often a reading is made, for the whole system: 15, 60 or 1440. */
  readingIntervalMinutes: number
  readingIntervalOptions: number[]
  periods: PowerRange[]
}

export interface PowerRangeInput {
  period: string
  minKw: number
  maxKw: number
}

export interface PowerReading {
  at: string
  intervalMinutes: number
  /** The part of the interval the site was up; its energy is kw x upMinutes / 60. */
  upMinutes: number
  /** One of the five periods, or "day" for a once-a-day reading. */
  period: string
  /** The period's name from the server ("Peak", "Whole day"). */
  periodLabel: string
  kw: number
  amps: number
  kwh: number
  source: 'generated' | 'metered'
}

export interface PowerDaySummary {
  intervalMinutes: number
  readings: number
  expectedReadings: number
  totalKwh: number
  maxAmps: number
  /** False for a day still in progress or with readings missing: not a finished day. */
  complete: boolean
}

export interface PowerDay {
  date: string
  summary: PowerDaySummary
  readings: PowerReading[]
}

/** The groupings a power consumption report can be shown in. */
export type BreakdownEvery = '15m' | '1h' | '1d' | '1w' | '1mo'

/** One choice of grouping: its own day limit, and whether it is greyed out
    for being finer than readings are made. */
export interface PowerBreakdownOption {
  every: BreakdownEvery
  label: string
  maxDays: number
  available: boolean
}

/** One bucket of a power consumption report, or its total across every
    bucket, covering [from, to) local time. The numeric fields are null, never
    0, when the bucket has no readings counted at all. complete is false when
    the bucket is still going or is missing readings. leftOutReadings counts
    readings made when the system read less often than this grouping, which
    could not be attributed to one bucket of it. */
export interface PowerBreakdownLine {
  from: string
  to: string
  kwh: number | null
  avgKw: number | null
  maxKw: number | null
  avgAmps: number | null
  maxAmps: number | null
  upMinutes: number
  readings: number
  expectedReadings: number
  complete: boolean
  leftOutReadings: number
}

/** A site's power consumption report: its kW readings grouped into every. */
export interface PowerBreakdown {
  siteId: string
  siteName: string
  from: string
  to: string
  every: BreakdownEvery
  readingIntervalMinutes: number
  timezone: string
  options: PowerBreakdownOption[]
  lines: PowerBreakdownLine[]
  total: PowerBreakdownLine
}

// Check-ins and reporting compliance (DECISIONS 106). Coloplus staff only: the
// endpoints refuse the customer role and none of this is shown to a customer.

export interface RegistryCheckin {
  id: string
  siteId: string
  coversFrom: string
  coversTo: string
  enteredAt: string
  enteredByName?: string
  note?: string
  /** False when it was entered more than 15 minutes after its end. */
  live: boolean
  /** True when the span was cut to the longest one a check-in may attest (48 h). */
  clamped: boolean
  state: 'active' | 'voided'
  voidReason?: string
  voidedAt?: string
  voidedByName?: string
}

export interface SiteCheckins {
  checkins: RegistryCheckin[]
  /** Where the last check-in ended; null when the site was never checked in. */
  trackedUntil: string | null
  dueAt: string | null
  gapMinutes: number
}

export interface CheckinOutageInput {
  from: string
  to: string
  reasonCode: string
  note?: string
}

export interface RecordCheckinInput {
  siteId: string
  /** The time the site was last seen up; now when left out. */
  to?: string
  note?: string
  outages: CheckinOutageInput[]
  clientKey: string
}

export interface RecordCheckinResult {
  checkin: RegistryCheckin
  /** How many of the outages sent wait for a supervisor. */
  pendingOutages: number
  repeated: boolean
}

export interface ComplianceFigures {
  expectedUpdates: number
  actualUpdates: number
  lateUpdates: number
  missedUpdates: number
  missingUpdates: number
  downSlots: number
  compliancePercent: number | null
  verifiedPercent: number | null
  eligibleMinutes: number
  verifiedMinutes: number
  unverifiedMinutes: number
}

export interface SiteCompliance {
  siteId: string
  siteName: string
  tenantId: string
  state: string
  trackedUntil: string | null
  totals: ComplianceFigures
  days: { date: string; figures: ComplianceFigures }[]
}

export interface ComplianceReport {
  from: string
  to: string
  gapMinutes: number
  totals: ComplianceFigures
  sites: SiteCompliance[]
}
