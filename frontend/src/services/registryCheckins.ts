import { getApi } from './api'
import { mapAxiosError } from './auth'
import type {
  ComplianceFigures,
  ComplianceReport,
  RecordCheckinInput,
  RecordCheckinResult,
  RegistryCheckin,
  SiteCheckins,
} from '../types'

// Check-ins and reporting compliance (DECISIONS 106): Coloplus staff only.

interface CheckinDTO {
  id: string
  site_id: string
  covers_from: string
  covers_to: string
  entered_at: string
  entered_by_name?: string
  note?: string
  live?: boolean
  clamped?: boolean
  state: 'active' | 'voided'
  void_reason?: string
  voided_at?: string
  voided_by_name?: string
}

interface FiguresDTO {
  expected_updates?: number
  actual_updates?: number
  late_updates?: number
  missed_updates?: number
  missing_updates?: number
  down_slots?: number
  compliance_percent?: number | null
  verified_percent?: number | null
  eligible_minutes?: number
  verified_minutes?: number
  unverified_minutes?: number
}

function mapCheckin(dto: CheckinDTO): RegistryCheckin {
  return {
    id: dto.id,
    siteId: dto.site_id,
    coversFrom: dto.covers_from,
    coversTo: dto.covers_to,
    enteredAt: dto.entered_at,
    enteredByName: dto.entered_by_name,
    note: dto.note || undefined,
    live: dto.live ?? false,
    clamped: dto.clamped ?? false,
    state: dto.state,
    voidReason: dto.void_reason || undefined,
    voidedAt: dto.voided_at || undefined,
    voidedByName: dto.voided_by_name || undefined,
  }
}

function mapFigures(dto: FiguresDTO | undefined): ComplianceFigures {
  return {
    expectedUpdates: dto?.expected_updates ?? 0,
    actualUpdates: dto?.actual_updates ?? 0,
    lateUpdates: dto?.late_updates ?? 0,
    missedUpdates: dto?.missed_updates ?? 0,
    missingUpdates: dto?.missing_updates ?? 0,
    downSlots: dto?.down_slots ?? 0,
    compliancePercent: dto?.compliance_percent ?? null,
    verifiedPercent: dto?.verified_percent ?? null,
    eligibleMinutes: dto?.eligible_minutes ?? 0,
    verifiedMinutes: dto?.verified_minutes ?? 0,
    unverifiedMinutes: dto?.unverified_minutes ?? 0,
  }
}

export async function recordCheckin(input: RecordCheckinInput): Promise<RecordCheckinResult> {
  try {
    const { data } = await getApi().post<{
      checkin: CheckinDTO
      outages?: { pending?: boolean }[]
      repeated?: boolean
    }>(`/sites/${input.siteId}/registry/check-in`, {
      to: input.to,
      note: input.note,
      client_key: input.clientKey,
      outages: input.outages.length
        ? input.outages.map((o) => ({
            from: o.from,
            to: o.to,
            reason_code: o.reasonCode,
            note: o.note,
          }))
        : undefined,
    })
    return {
      checkin: mapCheckin(data.checkin),
      pendingOutages: (data.outages ?? []).filter((o) => o.pending).length,
      repeated: data.repeated ?? false,
    }
  } catch (error) {
    throw mapAxiosError(error, 'Could not check this site in.')
  }
}

export async function fetchSiteCheckins(
  siteId: string,
  from?: string,
  to?: string
): Promise<SiteCheckins> {
  try {
    const { data } = await getApi().get<{
      checkins?: CheckinDTO[]
      tracked_until?: string | null
      due_at?: string | null
      gap_minutes?: number
    }>(`/sites/${siteId}/registry/check-ins`, { params: { from, to } })
    return {
      checkins: (data.checkins ?? []).map(mapCheckin),
      trackedUntil: data.tracked_until ?? null,
      dueAt: data.due_at ?? null,
      gapMinutes: data.gap_minutes ?? 0,
    }
  } catch (error) {
    throw mapAxiosError(error, 'Could not load the check-ins.')
  }
}

export async function voidCheckin(id: string, reason: string): Promise<RegistryCheckin> {
  try {
    const { data } = await getApi().post<CheckinDTO>(
      `/registry/check-ins/${encodeURIComponent(id)}/void`,
      { reason }
    )
    return mapCheckin(data)
  } catch (error) {
    throw mapAxiosError(error, 'Could not void this check-in.')
  }
}

export async function fetchCompliance(params: {
  from: string
  to: string
  region?: string
  siteId?: string
}): Promise<ComplianceReport> {
  try {
    const { data } = await getApi().get<{
      from: string
      to: string
      gap_minutes?: number
      totals?: FiguresDTO
      sites?: {
        site_id: string
        site_name: string
        tenant_id: string
        state: string
        tracked_until?: string | null
        totals?: FiguresDTO
        days?: { date: string; figures?: FiguresDTO }[]
      }[]
    }>('/registry/compliance', {
      params: { from: params.from, to: params.to, region: params.region, site_id: params.siteId },
    })
    return {
      from: data.from,
      to: data.to,
      gapMinutes: data.gap_minutes ?? 0,
      totals: mapFigures(data.totals),
      sites: (data.sites ?? []).map((site) => ({
        siteId: site.site_id,
        siteName: site.site_name,
        tenantId: site.tenant_id,
        state: site.state,
        trackedUntil: site.tracked_until ?? null,
        totals: mapFigures(site.totals),
        days: (site.days ?? []).map((day) => ({
          date: day.date,
          figures: mapFigures(day.figures),
        })),
      })),
    }
  } catch (error) {
    throw mapAxiosError(error, 'Could not load reporting compliance.')
  }
}
