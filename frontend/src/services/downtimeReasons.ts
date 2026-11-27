import { getApi } from './api'
import { mapAxiosError } from './auth'
import type { DowntimeReason } from '../types'
import type { DowntimeReasonChange, NewDowntimeReason } from '../types'

interface ReasonDTO {
  code: string
  component: string
  subgroup?: string
  label: string
  needs_note: boolean
  incident_category?: string
  active: boolean
}

function map(dto: ReasonDTO): DowntimeReason {
  return {
    code: dto.code,
    component: dto.component,
    subgroup: dto.subgroup || undefined,
    label: dto.label,
    needsNote: dto.needs_note,
    incidentCategory: dto.incident_category,
    active: dto.active,
  }
}

// Every reason, retired ones too, for the administrator who keeps the list.
export async function fetchAllDowntimeReasons(): Promise<DowntimeReason[]> {
  try {
    const { data } = await getApi().get<ReasonDTO[]>('/downtime-reasons/all')
    return data.map(map)
  } catch (error) {
    throw mapAxiosError(error, 'Could not load the downtime reasons.')
  }
}

export async function createDowntimeReason(input: NewDowntimeReason): Promise<DowntimeReason> {
  try {
    const { data } = await getApi().post<ReasonDTO>('/downtime-reasons', {
      component: input.component,
      subgroup: input.subgroup || undefined,
      label: input.label,
      needs_note: input.needsNote,
      incident_category: input.incidentCategory,
    })
    return map(data)
  } catch (error) {
    throw mapAxiosError(error, 'Could not add that reason.')
  }
}

export async function updateDowntimeReason(change: DowntimeReasonChange): Promise<DowntimeReason> {
  try {
    const { data } = await getApi().patch<ReasonDTO>(
      `/downtime-reasons/${encodeURIComponent(change.code)}`,
      { label: change.label, needs_note: change.needsNote, active: change.active }
    )
    return map(data)
  } catch (error) {
    throw mapAxiosError(error, 'Could not change that reason.')
  }
}
