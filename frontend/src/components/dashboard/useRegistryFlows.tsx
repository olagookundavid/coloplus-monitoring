import { useState, type ReactNode } from 'react'

import type { RegistryBoardSite } from '../../types'
import { CheckinPanel } from './CheckinPanel'
import { CreateTicketModal } from './CreateTicketModal'
import { FuelPanel } from './FuelPanel'
import { LogIncidentModal } from './LogIncidentModal'
import { PastOutagePanel } from './PastOutagePanel'
import { PowerModePanel } from './PowerModePanel'
import { RaiseDisputeModal } from './RaiseDisputeModal'
import { RegistryEventPanel, type RegistryEventKind } from './RegistryEventPanel'
import { RegistryPendingPanel, type PendingFlowMode } from './RegistryPendingPanel'
import { RequestMaintenanceModal } from './RequestMaintenanceModal'
import type { RequestChoice } from './RequestActions'

/** What a registry screen can open for a site: each opens its own form. */
export interface RegistryFlows {
  record: (kind: RegistryEventKind, siteId: string) => void
  /** Marks a site pending confirmation, or confirms a pending one as DOWN. */
  pending: (mode: PendingFlowMode, siteId: string) => void
  powerMode: (siteId: string) => void
  /** "Add a past outage": one that is already over (DECISIONS 093). */
  pastOutage: (siteId: string) => void
  fuel: (siteId: string) => void
  /** "Site is up": a check-in, with any downtime inside it (DECISIONS 106). */
  checkin: (siteId: string) => void
  /** A customer's dispute or question about a day or an outage. */
  request: (choice: RequestChoice) => void
  reportFault: () => void
  planMaintenance: () => void
}

type Open =
  | { kind: 'event'; event: RegistryEventKind; siteId: string }
  | { kind: 'pending'; mode: PendingFlowMode; siteId: string }
  | { kind: 'power' | 'past' | 'fuel' | 'checkin'; siteId: string }
  | null

// The forms behind the registry's actions, shared by the board and a site's
// report page so both open them the same way. Each open of a form gets its own
// number, so the form mounts fresh and makes its own client_key.
export function useRegistryFlows(sites: RegistryBoardSite[]): {
  flows: RegistryFlows
  element: ReactNode
} {
  const [open, setOpen] = useState<Open>(null)
  const [seq, setSeq] = useState(0)
  const [request, setRequest] = useState<RequestChoice | null>(null)
  const [faultOpen, setFaultOpen] = useState(false)
  const [maintenanceOpen, setMaintenanceOpen] = useState(false)

  function show(next: Open) {
    setSeq((value) => value + 1)
    setOpen(next)
  }

  const flows: RegistryFlows = {
    record: (event, siteId) => show({ kind: 'event', event, siteId }),
    pending: (mode, siteId) => show({ kind: 'pending', mode, siteId }),
    powerMode: (siteId) => show({ kind: 'power', siteId }),
    pastOutage: (siteId) => show({ kind: 'past', siteId }),
    fuel: (siteId) => show({ kind: 'fuel', siteId }),
    checkin: (siteId) => show({ kind: 'checkin', siteId }),
    request: setRequest,
    reportFault: () => setFaultOpen(true),
    planMaintenance: () => setMaintenanceOpen(true),
  }

  const site = open ? (sites.find((s) => s.siteId === open.siteId) ?? null) : null
  const close = () => setOpen(null)

  const element = (
    <>
      {open?.kind === 'event' && site && (
        <RegistryEventPanel key={seq} kind={open.event} site={site} onClose={close} />
      )}
      {open?.kind === 'pending' && site && (
        <RegistryPendingPanel key={`pending-${seq}`} mode={open.mode} site={site} onClose={close} />
      )}
      {open?.kind === 'power' && site && (
        <PowerModePanel key={`power-${seq}`} site={site} onClose={close} />
      )}
      {open?.kind === 'past' && site && (
        <PastOutagePanel key={`past-${seq}`} site={site} onClose={close} />
      )}
      {open?.kind === 'checkin' && site && (
        <CheckinPanel key={`checkin-${seq}`} site={site} onClose={close} />
      )}
      {open?.kind === 'fuel' && site && (
        <FuelPanel open onClose={close} siteId={site.siteId} siteName={site.siteName} />
      )}
      {request?.kind === 'dispute' && (
        <RaiseDisputeModal open onClose={() => setRequest(null)} target={request.target} />
      )}
      {request?.kind === 'ticket' && (
        <CreateTicketModal open onClose={() => setRequest(null)} target={request.target} />
      )}
      <LogIncidentModal open={faultOpen} onClose={() => setFaultOpen(false)} />
      <RequestMaintenanceModal open={maintenanceOpen} onClose={() => setMaintenanceOpen(false)} />
    </>
  )

  return { flows, element }
}
