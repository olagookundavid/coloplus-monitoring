// The Approvals inbox (GET /approvals): every second-person decision waiting for
// the signed-in person, whatever its kind. Mirrors dto.ApprovalItemDTO.

export type ApprovalKind =
  'daily_report' | 'report_correction' | 'registry_entry' | 'restoration' | 'maintenance'

export interface ApprovalItem {
  kind: ApprovalKind
  id: string
  siteId: string
  /** Falls back to the site id's code on screen when the name is missing. */
  siteName?: string
  title: string
  detail?: string
  /** Who made or asked for it. They may not decide it themselves. */
  byName?: string
  by?: string
  at: string
  /** False for something the signed-in person made themselves. */
  canDecide: boolean
}

export interface ApprovalsResult {
  items: ApprovalItem[]
  total: number
}

export const APPROVAL_KINDS: ApprovalKind[] = [
  'daily_report',
  'report_correction',
  'registry_entry',
  'restoration',
  'maintenance',
]

export const APPROVAL_KIND_LABELS: Record<ApprovalKind, string> = {
  daily_report: 'Daily reports',
  report_correction: 'Corrections',
  registry_entry: 'Late entries',
  restoration: 'Restorations',
  maintenance: 'Maintenance',
}

// One word for a badge on a single row.
export const APPROVAL_KIND_BADGES: Record<ApprovalKind, string> = {
  daily_report: 'Daily report',
  report_correction: 'Correction',
  registry_entry: 'Late entry',
  restoration: 'Restoration',
  maintenance: 'Maintenance',
}

/** The inbox lists at most this many; "Showing the oldest" appears when it is reached. */
export const APPROVAL_LIST_LIMIT = 200
