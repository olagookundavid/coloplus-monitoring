import { Link } from 'react-router-dom'
import { ChatBubbleLeftEllipsisIcon, ScaleIcon } from '@heroicons/react/24/outline'

import { ROUTES, ticketDetailPath } from '../../constants'
import type { Dispute, RegistryDayBasis, RegistryOutage, RequestTarget, Ticket } from '../../types'
import {
  dayRequestRule,
  disputeForOutage,
  disputesOnDay,
  outageTarget,
  disputeStatusLabel,
  formatDateTimeWAT,
  ticketsOnDay,
  ticketsOnOutage,
} from '../../utils'
import { Button, StatusBadge } from '../ui'

/** What the registry hands up when the customer chooses to dispute or ask. */
export type RequestChoice = { kind: 'dispute' | 'ticket'; target: RequestTarget }
export type RequestHandler = (choice: RequestChoice) => void

function DisputeLink({ dispute }: { dispute: Dispute }) {
  const { label, tone } = disputeStatusLabel(dispute.status)
  return (
    <Link
      to={`${ROUTES.CUSTOMER_DISPUTES}?dispute=${dispute.id}`}
      className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary-700 underline"
    >
      {dispute.ref}
      <StatusBadge label={label} tone={tone} />
    </Link>
  )
}

function TicketLink({ ticket }: { ticket: Ticket }) {
  return (
    <Link
      to={ticketDetailPath(ticket.id)}
      className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary-700 underline"
    >
      {ticket.ref}
    </Link>
  )
}

export interface OutageRequestActionsProps {
  outage: RegistryOutage
  siteName: string
  disputes: Dispute[]
  tickets: Ticket[]
  canDispute: boolean
  canAsk: boolean
  onRequest: RequestHandler
}

// What a customer can do about one outage: dispute it (or follow the open
// dispute that already covers it) and ask Coloplus about it.
export function OutageRequestActions({
  outage,
  siteName,
  disputes,
  tickets,
  canDispute,
  canAsk,
  onRequest,
}: OutageRequestActionsProps) {
  const target = outageTarget(outage, siteName)
  const existing = disputeForOutage(disputes, outage.id)
  const asked = ticketsOnOutage(tickets, outage.id)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {existing ? (
        <DisputeLink dispute={existing} />
      ) : (
        canDispute && (
          <Button
            variant="outline"
            size="sm"
            icon={ScaleIcon}
            className="min-h-11"
            onClick={() => onRequest({ kind: 'dispute', target })}
          >
            Dispute
          </Button>
        )
      )}
      {canAsk && (
        <Button
          variant="outline"
          size="sm"
          icon={ChatBubbleLeftEllipsisIcon}
          className="min-h-11"
          onClick={() => onRequest({ kind: 'ticket', target })}
        >
          Ask
        </Button>
      )}
      {asked.map((ticket) => (
        <TicketLink key={ticket.id} ticket={ticket} />
      ))}
    </div>
  )
}

export interface DayRequestsProps {
  siteId: string
  siteName: string
  date: string
  basis: RegistryDayBasis
  /** The day's approved report, when it has one. */
  reportId?: string
  today: string
  /** The outages that touched this day. */
  outages: RegistryOutage[]
  disputes: Dispute[]
  tickets: Ticket[]
  canDispute: boolean
  canAsk: boolean
  onRequest: RequestHandler
}

// The customer's way to act on what they are looking at: dispute or ask about
// the day, or about one of its outages. Only what the rules allow is offered,
// and when a day cannot be disputed yet the card says why and when.
export function DayRequests({
  siteId,
  siteName,
  date,
  basis,
  reportId,
  today,
  outages,
  disputes,
  tickets,
  canDispute,
  canAsk,
  onRequest,
}: DayRequestsProps) {
  const rule = dayRequestRule({ date, basis, reportId }, today)
  const target: RequestTarget = {
    siteId,
    siteName,
    date,
    reportId: rule.kind === 'dispute' ? rule.reportId : undefined,
  }
  const onDay = disputesOnDay(disputes, date)
  const dayDispute = onDay.find((dispute) => !dispute.aboutOutage)
  const askedOnDay = ticketsOnDay(tickets, date)
  if (!canDispute && !canAsk) return null

  return (
    <div className="mt-3 flex flex-col gap-3 border-t border-border pt-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
        Something wrong with this day?
      </p>
      {rule.kind === 'wait' && <p className="text-sm text-text-muted">{rule.why}</p>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {canDispute && rule.kind !== 'wait' && !dayDispute && (
          <Button
            variant="outline"
            size="sm"
            icon={ScaleIcon}
            className="min-h-11"
            onClick={() => onRequest({ kind: 'dispute', target })}
          >
            {rule.kind === 'missing' ? 'Report this day as missing' : 'Dispute this day'}
          </Button>
        )}
        {canAsk && (
          <Button
            variant="outline"
            size="sm"
            icon={ChatBubbleLeftEllipsisIcon}
            className="min-h-11"
            onClick={() => onRequest({ kind: 'ticket', target })}
          >
            Ask about this day
          </Button>
        )}
        {onDay.map((dispute) => (
          <DisputeLink key={dispute.id} dispute={dispute} />
        ))}
        {askedOnDay.map((ticket) => (
          <TicketLink key={ticket.id} ticket={ticket} />
        ))}
      </div>
      {outages.length > 0 && (
        <ul className="flex flex-col gap-2">
          {outages.map((outage) => (
            <li
              key={outage.id}
              className="flex flex-col gap-1 rounded-lg bg-surface-subtle p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="min-w-0 text-sm text-text">
                Outage {outage.ref ?? outage.label}: went down {formatDateTimeWAT(outage.startedAt)}
                ,{' '}
                {outage.restoredAt
                  ? `restored ${formatDateTimeWAT(outage.restoredAt)}`
                  : 'still down'}
              </span>
              <OutageRequestActions
                outage={outage}
                siteName={siteName}
                disputes={disputes}
                tickets={tickets}
                canDispute={canDispute}
                canAsk={canAsk}
                onRequest={onRequest}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
