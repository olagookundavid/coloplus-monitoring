import { getApi } from './api'
import { mapAxiosError } from './auth'
import type { ApprovalItem, ApprovalKind, ApprovalsResult } from '../types'

interface ApprovalItemDTO {
  kind: ApprovalKind
  id: string
  site_id: string
  site_name?: string
  title: string
  detail?: string
  by?: string
  by_name?: string
  at: string
  can_decide: boolean
}

function mapItem(dto: ApprovalItemDTO): ApprovalItem {
  return {
    kind: dto.kind,
    id: dto.id,
    siteId: dto.site_id,
    siteName: dto.site_name,
    title: dto.title,
    detail: dto.detail,
    by: dto.by,
    byName: dto.by_name,
    at: dto.at,
    canDecide: dto.can_decide,
  }
}

// GET /approvals lists only what the person may decide, oldest first, and
// decides nothing: each item is decided through its own kind's endpoint.
export async function fetchApprovals(): Promise<ApprovalsResult> {
  try {
    const { data } = await getApi().get<{ items?: ApprovalItemDTO[]; total?: number }>('/approvals')
    const items = (data.items ?? []).map(mapItem)
    return { items, total: data.total ?? items.length }
  } catch (error) {
    throw mapAxiosError(error, 'Could not load the approvals.')
  }
}
