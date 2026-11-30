// Mirrors dto.DisputeDTO (backend/internal/dto/disputes.go). RaisedBy/
// OwnerID/ResolvedBy are Coloplus's own view and left out for the customer
// (backend/internal/transport/http/mappers.go:297-309) -- always optional
// here, never assumed present.

// Mirrors domain.DisputeCategory.
export type DisputeCategory =
  | 'incorrect_outage'
  | 'missing_outage'
  | 'incorrect_served'
  | 'wrong_duration'
  | 'wrong_metric'
  | 'missing_report'
  | 'other'

// Mirrors domain.DisputeMetric.
export type DisputeMetric =
  'availability' | 'coverage' | 'outage_minutes' | 'served_minutes' | 'other'

// Mirrors domain.DisputeStatus.
export type DisputeStatus =
  'open' | 'under_review' | 'awaiting_evidence' | 'agreed_correction' | 'resolved' | 'closed'

export type DisputeParty = 'customer' | 'coloplus'
export type DisputeOutcome = 'upheld' | 'not_upheld'

export type DisputeEventKind = 'comment' | 'status'

export interface DisputeEvent {
  id: string
  party: DisputeParty
  kind: DisputeEventKind
  fromStatus?: DisputeStatus
  toStatus?: DisputeStatus
  body: string
  /** Only ever sent to Coloplus staff; stays undefined for the customer. */
  internal?: boolean
  authorId?: string
  authorName?: string
  createdAt: string
}

/**
 * The registry outage a dispute or ticket is about, as the customer sees it in
 * the outage list: the reference and the times, nothing about the cause.
 */
export interface AboutOutage {
  incidentId: string
  /** "INC-000123". */
  ref: string
  startedAt: string
  restoredAt?: string
}

/**
 * What a customer is raising a dispute or a question about, picked from the
 * registry: one finished or current day, or one outage. It fills the form in so
 * the customer does not retype the site, the date or the outage.
 */
export interface RequestTarget {
  siteId: string
  siteName: string
  /** One day, YYYY-MM-DD, Lagos time. */
  date?: string
  /** The approved report for that day. Disputing it can end in a corrected report. */
  reportId?: string
  /** The outage (its incident id) with the facts the customer is shown. */
  outage?: AboutOutage
}

export interface Dispute {
  id: string
  /** Server-formatted, e.g. "DSP-000123". */
  ref: string
  siteId: string
  siteName?: string
  reportId?: string
  reportLabel?: string
  intervalId?: string
  /** Set when the dispute is about one outage from the registry. */
  aboutOutage?: AboutOutage
  metric?: DisputeMetric
  periodFrom?: string
  periodTo?: string
  category: DisputeCategory
  title: string
  description: string
  status: DisputeStatus
  /** Whose move it is -- empty once closed. */
  waitingOn?: DisputeParty
  outcome?: DisputeOutcome
  resolution?: string
  resolutionReportId?: string
  resolutionReportLabel?: string
  /** Coloplus's decision. */
  resolvedAt?: string
  /** the customer's agreement -- a resolved dispute isn't closed until this is set. */
  acknowledgedAt?: string
  reopenCount: number
  createdAt: string
  updatedAt: string
  /** Coloplus's own view; left out for the customer. */
  raisedBy?: string
  raisedByName?: string
  ownerId?: string
  ownerName?: string
  resolvedBy?: string
  resolvedByName?: string
}

export interface DisputeDetail {
  dispute: Dispute
  events: DisputeEvent[]
}

export interface DisputeSummary {
  open: number
  withColoplus: number
  withCustomer: number
}

export interface RaiseDisputeInput {
  siteId: string
  reportId?: string
  intervalId?: string
  /** An outage from the registry (its incident id), instead of a report. */
  aboutIncidentId?: string
  metric?: DisputeMetric
  periodFrom?: string
  periodTo?: string
  category: DisputeCategory
  title: string
  description: string
}
