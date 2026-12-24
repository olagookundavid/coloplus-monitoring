import { getApi } from './api'
import { mapAxiosError } from './auth'
import type {
  AlertKind,
  AlertRecipientMode,
  AlertRecipientPerson,
  AlertRecipients,
  AwaitingAcceptanceSite,
  DowntimeReason,
  GeneratorState,
  GridState,
  RecordPastOutageInput,
  RecordPastOutageResult,
  RecordRegistryEventInput,
  RecordRegistryEventResult,
  RegistryBoard,
  RegistryBoardSite,
  RegistryDay,
  RegistryDayBasis,
  RegistryEvent,
  RegistryEventState,
  RegistryFuel,
  RegistryHour,
  RegistryIncidentRef,
  RegistryOutage,
  RegistryOutageFilter,
  RegistryOutagesPage,
  RegistryReason,
  RegistryReportSource,
  RegistrySegment,
  RegistryStatus,
  RegistryStatusBasis,
  RegistrySummary,
  RegistrySummaryFilter,
  RegistryToday,
  RegistryTotals,
  RegistryTrack,
  RegistryPower,
  PowerRanges,
  PowerRangeInput,
  PowerDay,
  BreakdownEvery,
  PowerBreakdown,
  PowerBreakdownLine,
  SiteOperations,
  SiteRegistry,
} from '../types'

/**
 * Real backend (spec section 12): GET /registry/board, GET /sites/:id/registry,
 * GET /registry/outages, POST /sites/:id/registry/events,
 * POST /registry/events/:id/void|approve|reject, GET /downtime-reasons,
 * GET|PUT /sites/:id/operations, GET|PUT /sites/:id/alert-recipients/:kind.
 * Request bodies are strict (decision 075): only declared fields are sent.
 */

interface ReasonDTO {
  code?: string
  component: string
  subgroup?: string
  fault?: string
  label: string
  note?: string
}

interface IncidentRefDTO {
  id: string
  label: string
}

interface FuelDTO {
  litres: number | null
  hours_left: number | null
  threshold_litres: number | null
  low: boolean
  basis: 'estimate'
}

interface PowerDTO {
  at: string
  interval_minutes: number
  period: string
  kw: number | null
  amps: number | null
  source: 'generated' | 'metered'
}

interface TodayDTO {
  downtime_minutes: number
  outages: number
  mttr_minutes: number | null
  availability_percent: number | null
  assumed_minutes?: number
}

interface BoardSiteDTO {
  site_id: string
  site_name: string
  tenant_id: string
  state: string
  status: RegistryStatus
  status_since: string | null
  status_basis?: RegistryStatusBasis
  confirm_entry_id?: string
  tracked_until?: string
  checkin_due_at?: string
  reason?: ReasonDTO | null
  incident?: IncidentRefDTO | null
  /** A customer gets the outage's id and reference instead of `incident`. */
  incident_id?: string
  incident_ref?: string
  generator?: GeneratorState | null
  generator_since?: string
  grid?: GridState | null
  power_mode?: { code: string; label: string } | null
  power_sources?: { code: string; label: string }[] | null
  fuel?: FuelDTO | null
  power?: PowerDTO | null
  today: TodayDTO
  today_status?: { value: string; from: string; to: string }[]
  live?: boolean
  pending_entries?: number
  can_change?: boolean
}

interface BoardDTO {
  as_of: string
  summary: {
    up: number
    down: number
    pending_confirmation?: number
    generators_running?: number
    low_fuel?: number
    downtime_minutes_today: number
  }
  sites: BoardSiteDTO[]
  awaiting_acceptance?: { site_id: string; site_name: string; stage: string }[]
}

function mapReason(dto?: ReasonDTO | string | null): RegistryReason | null {
  if (!dto) return null
  // A bare label is tolerated: the contract says "reason" without a shape on
  // segments and events.
  if (typeof dto === 'string') return { component: '', fault: dto, label: dto }
  return {
    code: dto.code,
    component: dto.component,
    subgroup: dto.subgroup || undefined,
    fault: dto.fault ?? dto.label,
    label: dto.label,
    note: dto.note,
  }
}

function mapIncident(dto?: IncidentRefDTO | null): RegistryIncidentRef | null {
  return dto ? { id: dto.id, label: dto.label } : null
}

function mapFuel(dto?: FuelDTO | null): RegistryFuel | null {
  if (!dto) return null
  return {
    litres: dto.litres ?? null,
    hoursLeft: dto.hours_left ?? null,
    thresholdLitres: dto.threshold_litres ?? null,
    low: dto.low,
    basis: 'estimate',
  }
}

function mapPower(dto?: PowerDTO | null): RegistryPower | null {
  if (!dto) return null
  return {
    at: dto.at,
    intervalMinutes: dto.interval_minutes,
    period: dto.period,
    kw: dto.kw ?? null,
    amps: dto.amps ?? null,
    source: dto.source,
  }
}

function mapToday(dto: TodayDTO): RegistryToday {
  return {
    downtimeMinutes: dto.downtime_minutes,
    outages: dto.outages,
    mttrMinutes: dto.mttr_minutes ?? null,
    availabilityPercent: dto.availability_percent ?? null,
    assumedMinutes: dto.assumed_minutes ?? 0,
  }
}

function mapBoardSite(dto: BoardSiteDTO): RegistryBoardSite {
  return {
    siteId: dto.site_id,
    siteName: dto.site_name,
    tenantId: dto.tenant_id,
    state: dto.state,
    status: dto.status,
    statusSince: dto.status_since ?? null,
    statusBasis: dto.status_basis ?? 'entered',
    reason: mapReason(dto.reason),
    incident: dto.incident_ref
      ? { id: dto.incident_id ?? '', label: dto.incident_ref }
      : mapIncident(dto.incident),
    generator: dto.generator,
    generatorSince: dto.generator_since,
    grid: dto.grid,
    powerMode: dto.power_mode ?? null,
    powerSources: dto.power_sources ?? undefined,
    fuel: mapFuel(dto.fuel),
    power: mapPower(dto.power),
    today: mapToday(dto.today),
    todayStatus: (dto.today_status ?? []).map((span) => ({
      value: span.value as RegistryStatus,
      from: span.from,
      to: span.to,
    })),
    live: dto.live ?? true,
    pendingEntries: dto.pending_entries ?? 0,
    canChange: dto.can_change ?? false,
    confirmEntryId: dto.confirm_entry_id,
    trackedUntil: dto.tracked_until,
    checkinDueAt: dto.checkin_due_at,
  }
}

function mapAwaiting(dto: {
  site_id: string
  site_name: string
  stage: string
}): AwaitingAcceptanceSite {
  return { siteId: dto.site_id, siteName: dto.site_name, stage: dto.stage }
}

export async function fetchRegistryBoard(region?: string): Promise<RegistryBoard> {
  try {
    const { data } = await getApi().get<BoardDTO>('/registry/board', {
      params: region ? { region } : undefined,
    })
    return {
      asOf: data.as_of,
      summary: {
        up: data.summary.up,
        down: data.summary.down,
        pendingConfirmation: data.summary.pending_confirmation ?? 0,
        generatorsRunning: data.summary.generators_running,
        lowFuel: data.summary.low_fuel,
        downtimeMinutesToday: data.summary.downtime_minutes_today,
      },
      sites: data.sites.map(mapBoardSite),
      awaitingAcceptance: (data.awaiting_acceptance ?? []).map(mapAwaiting),
    }
  } catch (error) {
    throw mapAxiosError(error, 'Could not load the Uptime Registry.')
  }
}

interface SegmentDTO {
  track: RegistryTrack
  value: string
  from: string
  to?: string | null
  assumed?: boolean
  reason?: ReasonDTO | string | null
  incident_id?: string
}

// "hour" is 0 to 23 in the contract's example; an ISO timestamp is tolerated
// and reduced to its WAT hour.
interface HourDTO {
  hour: number | string
  status: 'up' | 'down' | 'mixed' | 'pending_confirmation'
  down_minutes: number
}

interface TotalsDTO {
  downtime_minutes: number
  outages: number
  mttr_minutes: number | null
  availability_percent: number | null
  assumed_minutes?: number
  restored_outages?: number
  open_outages?: number
}

interface DayDTO {
  date: string
  basis: RegistryDayBasis
  segments?: SegmentDTO[]
  hours?: HourDTO[]
  totals?: TotalsDTO | null
  report?: { id: string; status: string; source: RegistryReportSource } | null
  closed?: boolean
  partial?: boolean
  live?: boolean
  carried_over_from?: string
  continues_next_day?: boolean
  revision?: number
  revised_at?: string
  verified_minutes?: number
  unverified_minutes?: number
}

interface EventDTO {
  id: string
  track: RegistryTrack
  value: string
  occurred_at: string
  entered_at: string
  entered_by_name?: string
  reason?: ReasonDTO | string | null
  note?: string
  state: RegistryEventState
  decided_by_name?: string
  void_reason?: string
  incident_id?: string
  pair_id?: string
}

interface SiteRegistryDTO {
  days: DayDTO[]
  events?: EventDTO[]
}

function parseHour(value: number | string): number {
  if (typeof value === 'number') return value
  if (/^\d{1,2}$/.test(value)) return Number(value)
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return 0
  const hour = parsed.toLocaleString('en-GB', {
    hour: '2-digit',
    hour12: false,
    timeZone: 'Africa/Lagos',
  })
  return Number(hour) % 24
}

function mapSegment(dto: SegmentDTO): RegistrySegment {
  return {
    track: dto.track,
    value: dto.value,
    from: dto.from,
    to: dto.to ?? null,
    assumed: dto.assumed ?? false,
    reasonLabel: mapReason(dto.reason)?.label,
    incidentId: dto.incident_id,
  }
}

function mapHour(dto: HourDTO): RegistryHour {
  return {
    hour: parseHour(dto.hour),
    status: dto.status,
    downMinutes: dto.down_minutes,
  }
}

function mapTotals(dto: TotalsDTO): RegistryTotals {
  return {
    downtimeMinutes: dto.downtime_minutes,
    outages: dto.outages,
    mttrMinutes: dto.mttr_minutes ?? null,
    availabilityPercent: dto.availability_percent ?? null,
    assumedMinutes: dto.assumed_minutes ?? 0,
    restoredOutages: dto.restored_outages,
    openOutages: dto.open_outages,
  }
}

function mapDay(dto: DayDTO): RegistryDay {
  return {
    date: dto.date,
    basis: dto.basis,
    segments: (dto.segments ?? []).map(mapSegment),
    hours: (dto.hours ?? []).map(mapHour),
    totals: dto.totals ? mapTotals(dto.totals) : null,
    report: dto.report ?? null,
    closed: dto.closed,
    partial: dto.partial,
    live: dto.live,
    carriedOverFrom: dto.carried_over_from,
    continuesNextDay: dto.continues_next_day,
    revision: dto.revision,
    revisedAt: dto.revised_at,
    verifiedMinutes: dto.verified_minutes,
    unverifiedMinutes: dto.unverified_minutes,
  }
}

function mapEvent(dto: EventDTO): RegistryEvent {
  return {
    id: dto.id,
    track: dto.track,
    value: dto.value,
    occurredAt: dto.occurred_at,
    enteredAt: dto.entered_at,
    enteredByName: dto.entered_by_name,
    reason: mapReason(dto.reason),
    note: dto.note,
    state: dto.state,
    decidedByName: dto.decided_by_name,
    voidReason: dto.void_reason,
    incidentId: dto.incident_id,
    pairId: dto.pair_id || undefined,
  }
}

export async function fetchSiteRegistry(
  siteId: string,
  from: string,
  to: string
): Promise<SiteRegistry> {
  try {
    const { data } = await getApi().get<SiteRegistryDTO>(`/sites/${siteId}/registry`, {
      params: { from, to },
    })
    return { days: data.days.map(mapDay), events: (data.events ?? []).map(mapEvent) }
  } catch (error) {
    throw mapAxiosError(error, "Could not load this site's registry.")
  }
}

// GET /registry/outages answers { outages, total, limit, offset }. A customer's
// rows carry status open or restored and no severity or owner; staff rows carry
// the incident's workflow status.
interface OutageDTO {
  incident_id: string
  incident?: IncidentRefDTO | null
  incident_ref?: string
  site_id?: string
  site_name?: string
  category?: string
  severity?: string
  status: string
  started_at: string
  restored_at?: string | null
  duration_minutes?: number | null
  reason?: ReasonDTO | null
  owner_name?: string
}

function mapOutage(dto: OutageDTO): RegistryOutage {
  return {
    id: dto.incident_id,
    label: dto.incident?.label || dto.incident_ref || dto.incident_id,
    ref: dto.incident_ref,
    siteId: dto.site_id,
    siteName: dto.site_name,
    category: dto.category,
    status: dto.status,
    severity: dto.severity,
    ownerName: dto.owner_name,
    reason: mapReason(dto.reason),
    startedAt: dto.started_at,
    restoredAt: dto.restored_at ?? null,
    durationMinutes: dto.duration_minutes ?? null,
  }
}

export async function fetchRegistryOutages(
  filter: RegistryOutageFilter
): Promise<RegistryOutagesPage> {
  try {
    const { data } = await getApi().get<{ outages?: OutageDTO[]; total?: number }>(
      '/registry/outages',
      {
        params: {
          from: filter.from,
          to: filter.to,
          site_id: filter.siteId || undefined,
          region: filter.region || undefined,
          status: filter.status || undefined,
          limit: filter.limit || undefined,
        },
      }
    )
    const rows = (data.outages ?? []).map(mapOutage)
    return { outages: rows, total: data.total ?? rows.length }
  } catch (error) {
    throw mapAxiosError(error, 'Could not load outages.')
  }
}

// GET /registry/summary answers the figures for a run of finished days across
// all the person's sites, so the all-sites Past reports view never has to ask
// every site in turn.
interface SummaryDayDTO {
  date: string
  sites: number
  downtime_minutes: number
  outages: number
  availability_percent: number | null
  assumed_minutes?: number
  closed_sites: number
  closing_sites: number
  carried_over_sites: number
  generator_hours?: number
  partial?: boolean
  restored_outages?: number
  open_outages?: number
}

interface SummaryDTO {
  from: string
  to: string
  sites_in_scope: number
  days?: SummaryDayDTO[]
  totals: {
    availability_percent: number | null
    downtime_minutes: number
    outages: number
    mttr_minutes: number | null
    assumed_minutes?: number
    sites: number
    days: number
    site_days: number
    restored_outages?: number
    open_outages?: number
  }
  hours?: {
    at: string
    sites: number
    downtime_minutes: number
    availability_percent: number | null
    partial: boolean
  }[]
  top_sites?: {
    site_id: string
    site_name: string
    region: string
    availability_percent: number | null
    downtime_minutes: number
    outages: number
    site_days: number
  }[]
  top_sites_capped?: boolean
}

export async function fetchRegistrySummary(
  filter: RegistrySummaryFilter
): Promise<RegistrySummary> {
  try {
    const { data } = await getApi().get<SummaryDTO>('/registry/summary', {
      params: {
        from: filter.from,
        to: filter.to,
        region: filter.region || undefined,
        site_id: filter.siteId || undefined,
        site_ids: filter.siteIds?.length ? filter.siteIds.join(',') : undefined,
        limit: filter.limit || undefined,
      },
    })
    return {
      from: data.from,
      to: data.to,
      sitesInScope: data.sites_in_scope,
      days: (data.days ?? []).map((day) => ({
        date: day.date,
        sites: day.sites,
        downtimeMinutes: day.downtime_minutes,
        outages: day.outages,
        availabilityPercent: day.availability_percent ?? null,
        assumedMinutes: day.assumed_minutes ?? 0,
        closedSites: day.closed_sites,
        closingSites: day.closing_sites,
        carriedOverSites: day.carried_over_sites,
        generatorHours: day.generator_hours,
        partial: day.partial,
        restoredOutages: day.restored_outages,
        openOutages: day.open_outages,
      })),
      hours: (data.hours ?? []).map((hour) => ({
        at: hour.at,
        sites: hour.sites,
        downtimeMinutes: hour.downtime_minutes,
        availabilityPercent: hour.availability_percent ?? null,
        partial: hour.partial,
      })),
      totals: {
        availabilityPercent: data.totals.availability_percent ?? null,
        downtimeMinutes: data.totals.downtime_minutes,
        outages: data.totals.outages,
        mttrMinutes: data.totals.mttr_minutes ?? null,
        assumedMinutes: data.totals.assumed_minutes ?? 0,
        sites: data.totals.sites,
        days: data.totals.days,
        siteDays: data.totals.site_days,
        restoredOutages: data.totals.restored_outages,
        openOutages: data.totals.open_outages,
      },
      topSites: (data.top_sites ?? []).map((site) => ({
        siteId: site.site_id,
        siteName: site.site_name,
        region: site.region,
        availabilityPercent: site.availability_percent ?? null,
        downtimeMinutes: site.downtime_minutes,
        outages: site.outages,
        siteDays: site.site_days,
      })),
      topSitesCapped: data.top_sites_capped ?? false,
    }
  } catch (error) {
    throw mapAxiosError(error, 'Could not load the summary for these days.')
  }
}

// POST /sites/:id/registry/events and POST /registry/events/:id/approve answer
// { event, generator_event?, incident?, pending, repeated? }: 201 for a new
// entry, 200 for a retry that had already been recorded.
interface RecordResponseDTO {
  event?: { state?: RegistryEventState; incident_id?: string }
  incident?: IncidentRefDTO | null
  pending?: boolean
  repeated?: boolean
}

function mapRecordResponse(data: RecordResponseDTO | undefined): RecordRegistryEventResult {
  const pending = data?.pending ?? data?.event?.state === 'pending_approval'
  const incident = data?.incident
  return {
    state: data?.event?.state,
    pending,
    incident: incident ? { id: incident.id, label: incident.label } : undefined,
    repeated: data?.repeated ?? false,
  }
}

export async function recordRegistryEvent(
  input: RecordRegistryEventInput
): Promise<RecordRegistryEventResult> {
  try {
    const { data } = await getApi().post<RecordResponseDTO>(
      `/sites/${input.siteId}/registry/events`,
      {
        track: input.track,
        value: input.value,
        occurred_at: input.occurredAt,
        reason_code: input.reasonCode,
        note: input.note,
        generator_running: input.generatorRunning,
        client_key: input.clientKey,
      }
    )
    return mapRecordResponse(data)
  } catch (error) {
    throw mapAxiosError(error, 'Could not record this change.')
  }
}

// POST /sites/:id/registry/past-outage answers { down, up, incident?, pending,
// repeated? }: 201 for a new outage, 200 for a retry already recorded.
interface PastOutageResponseDTO {
  incident?: IncidentRefDTO | null
  pending?: boolean
  repeated?: boolean
}

export async function recordPastOutage(
  input: RecordPastOutageInput
): Promise<RecordPastOutageResult> {
  try {
    const { data } = await getApi().post<PastOutageResponseDTO>(
      `/sites/${input.siteId}/registry/past-outage`,
      {
        from: input.from,
        to: input.to,
        reason_code: input.reasonCode,
        note: input.note,
        client_key: input.clientKey,
      }
    )
    const incident = data?.incident
    return {
      pending: data?.pending ?? false,
      incident: incident ? { id: incident.id, label: incident.label } : undefined,
      repeated: data?.repeated ?? false,
    }
  } catch (error) {
    throw mapAxiosError(error, 'Could not add this past outage.')
  }
}

export async function voidRegistryEvent(id: string, reason: string): Promise<void> {
  try {
    await getApi().post(`/registry/events/${id}/void`, { reason })
  } catch (error) {
    throw mapAxiosError(error, 'Could not void this entry.')
  }
}

export async function approveRegistryEvent(id: string): Promise<RecordRegistryEventResult> {
  try {
    const { data } = await getApi().post<RecordResponseDTO>(`/registry/events/${id}/approve`, {})
    return mapRecordResponse(data)
  } catch (error) {
    throw mapAxiosError(error, 'Could not approve this entry.')
  }
}

export async function rejectRegistryEvent(id: string, reason: string): Promise<void> {
  try {
    await getApi().post(`/registry/events/${id}/reject`, { reason })
  } catch (error) {
    throw mapAxiosError(error, 'Could not reject this entry.')
  }
}

interface DowntimeReasonDTO {
  code: string
  component: string
  subgroup?: string
  label: string
  needs_note: boolean
  incident_category?: string
  active: boolean
}

export async function fetchDowntimeReasons(): Promise<DowntimeReason[]> {
  try {
    const { data } = await getApi().get<DowntimeReasonDTO[] | { reasons: DowntimeReasonDTO[] }>(
      '/downtime-reasons'
    )
    const rows = Array.isArray(data) ? data : data.reasons
    return rows.map((dto) => ({
      code: dto.code,
      component: dto.component,
      subgroup: dto.subgroup || undefined,
      label: dto.label,
      needsNote: dto.needs_note,
      incidentCategory: dto.incident_category,
      active: dto.active,
    }))
  } catch (error) {
    throw mapAxiosError(error, 'Could not load the downtime reasons.')
  }
}

interface SiteOperationsDTO {
  consumption_lph: number | null
  tank_capacity_litres: number | null
  fuel_threshold_litres: number | null
  registry_started_on: string | null
}

function mapOperations(dto: SiteOperationsDTO): SiteOperations {
  return {
    consumptionLph: dto.consumption_lph ?? null,
    tankCapacityLitres: dto.tank_capacity_litres ?? null,
    fuelThresholdLitres: dto.fuel_threshold_litres ?? null,
    registryStartedOn: dto.registry_started_on ?? null,
  }
}

export async function fetchSiteOperations(siteId: string): Promise<SiteOperations> {
  try {
    const { data } = await getApi().get<SiteOperationsDTO>(`/sites/${siteId}/operations`)
    return mapOperations(data)
  } catch (error) {
    throw mapAxiosError(error, "Could not load this site's operating values.")
  }
}

export async function updateSiteOperations(
  siteId: string,
  values: SiteOperations
): Promise<SiteOperations> {
  try {
    const { data } = await getApi().put<SiteOperationsDTO>(`/sites/${siteId}/operations`, {
      consumption_lph: values.consumptionLph,
      tank_capacity_litres: values.tankCapacityLitres,
      fuel_threshold_litres: values.fuelThresholdLitres,
      registry_started_on: values.registryStartedOn,
    })
    return mapOperations(data)
  } catch (error) {
    throw mapAxiosError(error, "Could not save this site's operating values.")
  }
}

interface AlertPersonDTO {
  id: string
  name: string
  role?: string
  role_name?: string
}

function mapPerson(dto: AlertPersonDTO): AlertRecipientPerson {
  return { id: dto.id, name: dto.name, role: dto.role, roleName: dto.role_name }
}

interface AlertRecipientsDTO {
  mode: AlertRecipientMode
  user_ids?: string[]
  role_ids?: string[]
  role_choices?: { id: string; name: string }[]
  resolved?: AlertPersonDTO[]
  candidates?: AlertPersonDTO[]
  is_default?: boolean
}

function mapRecipients(dto: AlertRecipientsDTO): AlertRecipients {
  return {
    mode: dto.mode,
    userIds: dto.user_ids ?? [],
    roleIds: dto.role_ids ?? [],
    roleChoices: dto.role_choices ?? [],
    resolved: (dto.resolved ?? []).map(mapPerson),
    candidates: (dto.candidates ?? []).map(mapPerson),
    isDefault: dto.is_default ?? false,
  }
}

export async function fetchAlertRecipients(
  siteId: string,
  kind: AlertKind
): Promise<AlertRecipients> {
  try {
    const { data } = await getApi().get<AlertRecipientsDTO>(
      `/sites/${siteId}/alert-recipients/${kind}`
    )
    return mapRecipients(data)
  } catch (error) {
    throw mapAxiosError(error, 'Could not load who gets this alert.')
  }
}

export async function updateAlertRecipients(
  siteId: string,
  kind: AlertKind,
  value: { mode: AlertRecipientMode; userIds: string[]; roleIds: string[] }
): Promise<AlertRecipients> {
  try {
    const { data } = await getApi().put<AlertRecipientsDTO>(
      `/sites/${siteId}/alert-recipients/${kind}`,
      {
        mode: value.mode,
        user_ids: value.mode === 'selected' ? value.userIds : [],
        role_ids: value.mode === 'roles' ? value.roleIds : [],
      }
    )
    return mapRecipients(data)
  } catch (error) {
    throw mapAxiosError(error, 'Could not save who gets this alert.')
  }
}

interface PowerRangesDTO {
  timezone: string
  complete: boolean
  reading_interval_minutes: number
  reading_interval_options?: number[] | null
  periods: {
    period: string
    label: string
    start_hour: number
    end_hour: number
    hours: number
    min_kw: number | null
    max_kw: number | null
    min_amps: number | null
    max_amps: number | null
  }[]
}

function mapPowerRanges(dto: PowerRangesDTO): PowerRanges {
  return {
    timezone: dto.timezone,
    complete: dto.complete,
    readingIntervalMinutes: dto.reading_interval_minutes,
    readingIntervalOptions: dto.reading_interval_options ?? [],
    periods: dto.periods.map((p) => ({
      period: p.period,
      label: p.label,
      startHour: p.start_hour,
      endHour: p.end_hour,
      hours: p.hours,
      minKw: p.min_kw ?? null,
      maxKw: p.max_kw ?? null,
      minAmps: p.min_amps ?? null,
      maxAmps: p.max_amps ?? null,
    })),
  }
}

/** The five kW ranges of a site (DECISIONS 101), for staff who configure sites. */
export async function fetchPowerRanges(siteId: string): Promise<PowerRanges> {
  try {
    const { data } = await getApi().get<PowerRangesDTO>(`/sites/${siteId}/power-ranges`)
    return mapPowerRanges(data)
  } catch (error) {
    throw mapAxiosError(error, "Could not load this site's kW ranges.")
  }
}

/** Sets all five ranges at once. Only the kW values are sent: the hours and the
    amps are the system's, and the server refuses anything else. */
export async function savePowerRanges(
  siteId: string,
  periods: PowerRangeInput[]
): Promise<PowerRanges> {
  try {
    const { data } = await getApi().put<PowerRangesDTO>(`/sites/${siteId}/power-ranges`, {
      periods: periods.map((p) => ({ period: p.period, min_kw: p.minKw, max_kw: p.maxKw })),
    })
    return mapPowerRanges(data)
  } catch (error) {
    throw mapAxiosError(error, "Could not save this site's kW ranges.")
  }
}

interface PowerDayDTO {
  date: string
  summary: {
    interval_minutes: number
    readings: number
    expected_readings: number
    total_kwh: number
    max_amps: number
    complete: boolean
  }
  readings: {
    at: string
    interval_minutes: number
    up_minutes: number
    period: string
    period_label: string
    kw: number
    amps: number
    kwh: number
    source: 'generated' | 'metered'
  }[]
}

/** One local day of readings with the day's totals (needs registry.detail). */
export async function fetchPowerDay(siteId: string, date: string): Promise<PowerDay> {
  try {
    const { data } = await getApi().get<PowerDayDTO>(`/sites/${siteId}/power`, {
      params: { date },
    })
    return {
      date: data.date,
      summary: {
        intervalMinutes: data.summary.interval_minutes,
        readings: data.summary.readings,
        expectedReadings: data.summary.expected_readings,
        totalKwh: data.summary.total_kwh,
        maxAmps: data.summary.max_amps,
        complete: data.summary.complete,
      },
      readings: (data.readings ?? []).map((r) => ({
        at: r.at,
        intervalMinutes: r.interval_minutes,
        upMinutes: r.up_minutes,
        period: r.period,
        periodLabel: r.period_label,
        kw: r.kw,
        amps: r.amps,
        kwh: r.kwh,
        source: r.source,
      })),
    }
  } catch (error) {
    throw mapAxiosError(error, 'Could not load the power readings.')
  }
}

interface PowerBreakdownOptionDTO {
  every: BreakdownEvery
  label: string
  max_days: number
  available: boolean
}

interface PowerBreakdownLineDTO {
  from: string
  to: string
  kwh: number | null
  avg_kw: number | null
  max_kw: number | null
  avg_amps: number | null
  max_amps: number | null
  up_minutes: number
  readings: number
  expected_readings: number
  complete: boolean
  left_out_readings: number
}

interface PowerBreakdownDTO {
  site_id: string
  site_name: string
  from: string
  to: string
  every: BreakdownEvery
  reading_interval_minutes: number
  timezone: string
  options: PowerBreakdownOptionDTO[]
  lines: PowerBreakdownLineDTO[]
  total: PowerBreakdownLineDTO
}

function mapPowerBreakdownLine(l: PowerBreakdownLineDTO): PowerBreakdownLine {
  return {
    from: l.from,
    to: l.to,
    kwh: l.kwh,
    avgKw: l.avg_kw,
    maxKw: l.max_kw,
    avgAmps: l.avg_amps,
    maxAmps: l.max_amps,
    upMinutes: l.up_minutes,
    readings: l.readings,
    expectedReadings: l.expected_readings,
    complete: l.complete,
    leftOutReadings: l.left_out_readings,
  }
}

/** A site's power consumption report, grouped by `every` (server picks the
    finest that fits the range when left out; needs registry.detail). */
export async function fetchPowerBreakdown(
  siteId: string,
  from: string,
  to: string,
  every?: BreakdownEvery
): Promise<PowerBreakdown> {
  try {
    const { data } = await getApi().get<PowerBreakdownDTO>(`/sites/${siteId}/power/breakdown`, {
      params: { from, to, every },
    })
    return {
      siteId: data.site_id,
      siteName: data.site_name,
      from: data.from,
      to: data.to,
      every: data.every,
      readingIntervalMinutes: data.reading_interval_minutes,
      timezone: data.timezone,
      options: data.options.map((o) => ({
        every: o.every,
        label: o.label,
        maxDays: o.max_days,
        available: o.available,
      })),
      lines: data.lines.map(mapPowerBreakdownLine),
      total: mapPowerBreakdownLine(data.total),
    }
  } catch (error) {
    throw mapAxiosError(error, 'Could not load the power consumption report.')
  }
}
