import type { Dispute, RegistryDayBasis, RegistryOutage, RequestTarget, Ticket } from '../types'
import { shiftDate } from './registryDisplay'

// The rules for what a customer may raise from the registry (DECISIONS 082).
// The backend enforces the same ones; these only decide which button to show
// and what to say when there is none.

/** A report can be called missing once it is this many days late. */
export const MISSING_REPORT_GRACE_DAYS = 2

export type DayRequestRule =
  /** The day has an approved report: it can be disputed, ending in a corrected report. */
  | { kind: 'dispute'; reportId: string }
  /** No approved report and it is overdue: the customer can say it is missing. */
  | { kind: 'missing' }
  /** Not disputable yet; `why` says so in plain words. */
  | { kind: 'wait'; why: string }

export function dayRequestRule(
  day: { date: string; basis: RegistryDayBasis; reportId?: string },
  today: string
): DayRequestRule {
  if (day.basis === 'live' || day.date >= today) {
    return {
      kind: 'wait',
      why: 'Today is live and not final. You can dispute it from tomorrow, and ask a question any time.',
    }
  }
  if (day.basis === 'closing') {
    return {
      kind: 'wait',
      why: 'This day is closing and its figures will be final shortly. You can dispute it once it has closed, and ask a question now.',
    }
  }
  if (day.basis === 'approved' && day.reportId) return { kind: 'dispute', reportId: day.reportId }
  if (day.date <= shiftDate(today, -MISSING_REPORT_GRACE_DAYS)) return { kind: 'missing' }
  return {
    kind: 'wait',
    why: `This day is waiting for approval. If its report has not arrived by ${shiftDate(day.date, MISSING_REPORT_GRACE_DAYS)}, you can raise it as missing. You can ask a question now.`,
  }
}

/** Open disputes (not closed) that touch one day: about the day or about an outage on it. */
export function disputesOnDay(disputes: Dispute[], date: string): Dispute[] {
  return disputes.filter(
    (dispute) =>
      dispute.status !== 'closed' &&
      dispute.periodFrom !== undefined &&
      dispute.periodTo !== undefined &&
      dispute.periodFrom <= date &&
      date <= dispute.periodTo
  )
}

/** The open dispute that already covers this exact outage, if any. */
export function disputeForOutage(disputes: Dispute[], incidentId: string): Dispute | undefined {
  return disputes.find(
    (dispute) => dispute.status !== 'closed' && dispute.aboutOutage?.incidentId === incidentId
  )
}

/** The open dispute about exactly this day (not about an outage), if any. */
export function disputeForDay(disputes: Dispute[], date: string): Dispute | undefined {
  return disputes.find(
    (dispute) =>
      dispute.status !== 'closed' &&
      !dispute.aboutOutage &&
      dispute.periodFrom === date &&
      dispute.periodTo === date
  )
}

/** Tickets that name one day or one outage. */
export function ticketsOnDay(tickets: Ticket[], date: string): Ticket[] {
  return tickets.filter((ticket) => ticket.status !== 'resolved' && ticket.aboutDate === date)
}

export function ticketsOnOutage(tickets: Ticket[], incidentId: string): Ticket[] {
  return tickets.filter(
    (ticket) => ticket.status !== 'resolved' && ticket.aboutOutage?.incidentId === incidentId
  )
}

/** A registry outage as the target of a request. */
export function outageTarget(outage: RegistryOutage, siteName: string): RequestTarget {
  return {
    siteId: outage.siteId ?? '',
    siteName,
    outage: {
      incidentId: outage.id,
      ref: outage.ref ?? outage.label,
      startedAt: outage.startedAt,
      restoredAt: outage.restoredAt ?? undefined,
    },
  }
}
