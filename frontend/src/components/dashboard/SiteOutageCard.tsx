import { useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  CheckCircleIcon,
  ExclamationTriangleIcon,
  MegaphoneIcon,
  UserPlusIcon,
} from '@heroicons/react/24/outline'

import { useAuth } from '../../contexts'
import {
  APPROVALS_QUERY_KEY,
  INCIDENT_SUMMARY_QUERY_KEY,
  REGISTRY_QUERY_KEY,
  REPORTER_INCIDENT_QUERY_KEY,
  REPORTER_INCIDENTS_QUERY_KEY,
  useAlertRecipients,
  useAssignIncidentMutation,
  usePublishIncidentMutation,
  useRegistryOutages,
  useNow,
  useReporterIncidentDetail,
  useRestoreIncidentMutation,
  useTransitionIncidentMutation,
  useUpdateIncidentMutation,
} from '../../hooks'
import { AuthApiError } from '../../services'
import type {
  IncidentUpdateEntry,
  IncidentWorkflowStatus,
  RegistryBoardSite,
  ReporterIncident,
} from '../../types'
import {
  formatAuditWhen,
  formatDateTimeWAT,
  nameOrId,
  severityLabel,
  shiftDate,
  toast,
  watToday,
} from '../../utils'
import { SkeletonDetailPane } from '../skeletons'
import {
  AlertBanner,
  Button,
  ConfirmDialog,
  ConfirmSummary,
  Input,
  Select,
  StatusBadge,
  Textarea,
  type StatusTone,
} from '../ui'

const STATUS_LABEL: Record<IncidentWorkflowStatus, { label: string; tone: StatusTone }> = {
  reported: { label: 'Reported', tone: 'danger' },
  acknowledged: { label: 'Acknowledged', tone: 'warning' },
  assigned: { label: 'Assigned', tone: 'warning' },
  in_progress: { label: 'In progress', tone: 'warning' },
  restored: { label: 'Restored, waiting to be verified', tone: 'info' },
  verified: { label: 'Verified, ready to close', tone: 'info' },
  closed: { label: 'Closed', tone: 'neutral' },
}

// Statuses from which "restored" is a valid next step (the workflow's own rule).
const CAN_BE_RESTORED: IncidentWorkflowStatus[] = [
  'reported',
  'acknowledged',
  'assigned',
  'in_progress',
]
const OUTAGE_LOOKBACK_DAYS = 120

// datetime-local works in the browser's local wall-clock time, like the other
// time fields in this app (the registry forms, FuelPanel).
function localInput(ms: number): string {
  const offsetMs = new Date(ms).getTimezoneOffset() * 60000
  return new Date(ms - offsetMs).toISOString().slice(0, 16)
}

function isoFromLocal(value: string): string {
  return new Date(value).toISOString()
}

type PendingAction =
  | { kind: 'acknowledge' }
  | { kind: 'assign'; ownerId: string; ownerName: string; note: string }
  | { kind: 'publish' }
  | { kind: 'restore'; atIso: string; note: string }
  | { kind: 'verify'; atIso: string; note: string }
  | { kind: 'close'; rootCause: string }

const CONFIRM_COPY: Record<
  PendingAction['kind'],
  { title: string; description: string; label: string; tone: 'success' | 'info' | 'warning' }
> = {
  acknowledge: {
    title: 'Acknowledge this outage?',
    description: 'It shows the outage has been seen and is being looked at.',
    label: 'Acknowledge',
    tone: 'info',
  },
  assign: {
    title: 'Assign this outage?',
    description: 'The person becomes its owner and is the one asked for updates.',
    label: 'Assign',
    tone: 'info',
  },
  publish: {
    title: 'Publish this outage to the customer?',
    description:
      'The customer can then read updates written for them. A closed incident cannot be published, so do it before closing.',
    label: 'Publish',
    tone: 'success',
  },
  restore: {
    title: 'Record restoration?',
    description:
      'This is the observed time power came back, not a target. A different person then verifies it.',
    label: 'Record restoration',
    tone: 'success',
  },
  verify: {
    title: 'Verify the restoration?',
    description: 'You confirm, from a new observation, that power is back. Then it can be closed.',
    label: 'Verify',
    tone: 'success',
  },
  close: {
    title: 'Close this incident?',
    description: 'A closed incident is frozen: nothing more can be added to it.',
    label: 'Close incident',
    tone: 'warning',
  },
}

export interface SiteOutageCardProps {
  site: RegistryBoardSite
  /** incidents.manage: assign, plan, publish, verify, close. */
  canManage: boolean
  /** incidents.create: notes and recording restoration. */
  canRecord: boolean
}

// The outage tab of the site panel: the incident the site's DOWN opened, who
// owns it, where it stands and what can be done next. It finds the incident the
// board points at, or the site's most recent outage when the site is up.
export function SiteOutageCard({ site, canManage, canRecord }: SiteOutageCardProps) {
  const today = watToday()
  const recent = useRegistryOutages(
    { from: shiftDate(today, -OUTAGE_LOOKBACK_DAYS), to: today, siteId: site.siteId, limit: 1 },
    !site.incident
  )
  const incidentId = site.incident?.id ?? recent.data?.outages[0]?.id
  const detail = useReporterIncidentDetail(incidentId)

  if (!incidentId) {
    if (recent.isLoading) return <SkeletonDetailPane />
    if (recent.isError) {
      return (
        <AlertBanner
          tone="warning"
          icon={ExclamationTriangleIcon}
          title="Could not look for an outage on this site."
          description="Try again in a moment."
        />
      )
    }
    return (
      <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-text-muted">
        <p className="font-medium text-text">No outage on record</p>
        <p className="mt-1">
          When this site is marked DOWN, its incident appears here with the steps to run it.
        </p>
      </div>
    )
  }
  if (detail.isLoading) return <SkeletonDetailPane />
  if (detail.isError || !detail.data) {
    return (
      <AlertBanner
        tone="warning"
        icon={ExclamationTriangleIcon}
        title="Could not open this incident."
        description="It may have been removed, or you may not be able to see it. Try again in a moment."
      />
    )
  }
  return (
    <OutageDetail
      key={detail.data.incident.id}
      site={site}
      incident={detail.data.incident}
      updates={detail.data.updates}
      canManage={canManage}
      canRecord={canRecord}
    />
  )
}

interface OutageDetailProps {
  site: RegistryBoardSite
  incident: ReporterIncident
  updates: IncidentUpdateEntry[]
  canManage: boolean
  canRecord: boolean
}

function OutageDetail({ site, incident, updates, canManage, canRecord }: OutageDetailProps) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const candidates = useAlertRecipients(site.siteId, 'site_down', canManage)
  const people = candidates.data?.candidates ?? []

  const assign = useAssignIncidentMutation()
  const transition = useTransitionIncidentMutation()
  const publish = usePublishIncidentMutation()
  const restore = useRestoreIncidentMutation()
  const update = useUpdateIncidentMutation()

  const [pending, setPending] = useState<PendingAction | null>(null)
  const busy = useRef(false)

  const [ownerId, setOwnerId] = useState(incident.ownerId ?? '')
  const [assignNote, setAssignNote] = useState('')
  const [nextAction, setNextAction] = useState(incident.nextAction ?? '')
  const [nextUpdate, setNextUpdate] = useState('')
  const [target, setTarget] = useState('')
  const [note, setNote] = useState('')
  const [customerBody, setCustomerBody] = useState('')
  const [restoreAt, setRestoreAt] = useState(() => localInput(Date.now()))
  const [restoreNote, setRestoreNote] = useState('')
  const [verifyAt, setVerifyAt] = useState(() => localInput(Date.now()))
  const [verifyNote, setVerifyNote] = useState('')
  const [rootCause, setRootCause] = useState('')

  const { label: statusText, tone: statusTone } = STATUS_LABEL[incident.status]
  const { label: severityText, tone: severityTone } = severityLabel(incident.severity)
  const isOpen = incident.status !== 'closed'
  const isRestored = ['restored', 'verified', 'closed'].includes(incident.status)
  const published = Boolean(incident.publishedAt)
  const canAssign = isOpen && !['restored', 'verified'].includes(incident.status)
  const canRestore = (canManage || canRecord) && CAN_BE_RESTORED.includes(incident.status)
  const canNote = (canManage || canRecord) && isOpen
  const isRestorer = Boolean(user && incident.restoredBy && incident.restoredBy === user.id)
  const siteUpButOpen = site.status === 'up' && !isRestored

  const nowMs = useNow()
  const startedMs = new Date(incident.startedAt).getTime()

  function refresh() {
    for (const key of [
      REGISTRY_QUERY_KEY,
      REPORTER_INCIDENT_QUERY_KEY,
      REPORTER_INCIDENTS_QUERY_KEY,
      INCIDENT_SUMMARY_QUERY_KEY,
      APPROVALS_QUERY_KEY,
    ]) {
      queryClient.invalidateQueries({ queryKey: key })
    }
  }

  // One door for every action: refuses a second click while one is running, says
  // what happened in plain words, and always refreshes, so a stale panel (someone
  // else got there first: 404 or 409) catches up instead of staying wrong.
  async function perform(action: () => Promise<unknown>, success: string, after?: () => void) {
    if (busy.current) return
    busy.current = true
    try {
      await action()
      toast.success(success)
      after?.()
    } catch (error) {
      const stale = error instanceof AuthApiError && (error.status === 404 || error.status === 409)
      const message =
        error instanceof Error && error.message ? error.message : 'That did not go through.'
      toast.error(stale ? `${message} The outage has been refreshed.` : message)
    } finally {
      busy.current = false
      setPending(null)
      refresh()
    }
  }

  function confirm() {
    if (!pending) return
    const id = incident.id
    switch (pending.kind) {
      case 'acknowledge':
        return void perform(
          () => transition.mutateAsync({ id, input: { status: 'acknowledged' } }),
          'Acknowledged.'
        )
      case 'assign':
        return void perform(
          () =>
            assign.mutateAsync({
              id,
              input: { ownerId: pending.ownerId, note: pending.note || undefined },
            }),
          `Assigned to ${pending.ownerName}.`,
          () => setAssignNote('')
        )
      case 'publish':
        return void perform(() => publish.mutateAsync(id), 'Published to the customer.')
      case 'restore':
        return void perform(
          () => restore.mutateAsync({ id, at: pending.atIso, note: pending.note || undefined }),
          'Restoration recorded. Someone else now verifies it.',
          () => setRestoreNote('')
        )
      case 'verify':
        return void perform(
          () =>
            transition.mutateAsync({
              id,
              input: { status: 'verified', at: pending.atIso, note: pending.note },
            }),
          'Verified. It can be closed now.',
          () => setVerifyNote('')
        )
      case 'close':
        return void perform(
          () =>
            transition.mutateAsync({
              id,
              input: { status: 'closed', rootCause: pending.rootCause },
            }),
          'Incident closed.'
        )
    }
  }

  const anyPending =
    assign.isPending ||
    transition.isPending ||
    publish.isPending ||
    restore.isPending ||
    update.isPending

  // ---- checks that explain why a button is off, in words ----
  const restoreError = !restoreAt
    ? 'Say when power came back.'
    : new Date(restoreAt).getTime() > nowMs
      ? 'Restoration cannot be in the future.'
      : new Date(restoreAt).getTime() < startedMs
        ? 'Restoration cannot be before the outage started.'
        : null
  const verifyError = isRestorer
    ? 'You recorded the restoration, so someone else has to verify it.'
    : verifyNote.trim().length < 1
      ? 'Describe the new observation that confirms power is back.'
      : !verifyAt
        ? 'Say when you observed it.'
        : new Date(verifyAt).getTime() > nowMs
          ? 'The observation cannot be in the future.'
          : incident.restoredAt &&
              new Date(verifyAt).getTime() < new Date(incident.restoredAt).getTime()
            ? 'The observation has to be after restoration was recorded.'
            : null
  const planHasContent = Boolean(nextAction.trim() || nextUpdate || target)
  const planError = !planHasContent
    ? 'Fill in at least one of the three.'
    : nextUpdate && new Date(nextUpdate).getTime() <= nowMs
      ? 'The next update has to be in the future.'
      : target && new Date(target).getTime() < startedMs
        ? 'The restoration target cannot be before the outage started.'
        : null

  const ownerName = people.find((p) => p.id === ownerId)?.name

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge label={severityText} tone={severityTone} />
        <span className="text-sm text-text-muted">{incident.ref}</span>
        <StatusBadge label={statusText} tone={statusTone} />
        {incident.overdue && <StatusBadge label="Update overdue" tone="danger" />}
        <StatusBadge
          label={published ? 'Published to the customer' : 'Not published'}
          tone="neutral"
        />
      </div>
      <h3 className="break-words text-base font-semibold text-text">{incident.title}</h3>

      {!isOpen && (
        <AlertBanner
          tone="info"
          title="This incident is closed."
          description="It is frozen: nothing more can be added. Its record stays as it is."
        />
      )}
      {isOpen && siteUpButOpen && (
        <AlertBanner
          tone="warning"
          icon={ExclamationTriangleIcon}
          title="The site is marked UP but this incident has no restoration recorded yet."
          description={
            canRestore
              ? 'Record when power came back below, so the incident and the site agree.'
              : 'Someone who can record restoration needs to do it, so the incident and the site agree.'
          }
        />
      )}
      {!canManage && (
        <p className="text-xs text-text-muted">
          {canRecord
            ? 'You can add a note and record restoration. Assigning, publishing, verifying and closing are for the roles that manage incidents.'
            : 'For reading only. Your account does not change incidents.'}
        </p>
      )}

      <dl className="divide-y divide-border rounded-lg border border-border text-sm">
        <Fact
          label="Owner"
          value={incident.ownerId ? nameOrId(incident.ownerName, incident.ownerId) : 'Unassigned'}
        />
        <Fact label="Started" value={formatDateTimeWAT(incident.startedAt)} />
        <Fact
          label="Restored"
          value={
            incident.restoredAt
              ? `${formatDateTimeWAT(incident.restoredAt)}${incident.restoredByName ? ` · ${incident.restoredByName}` : ''}`
              : '—'
          }
        />
        {incident.verifiedAt && (
          <Fact
            label="Verified"
            value={`${formatDateTimeWAT(incident.verifiedAt)}${incident.verifiedByName ? ` · ${incident.verifiedByName}` : ''}`}
          />
        )}
        <Fact label="Next action" value={incident.nextAction || '—'} />
        <Fact
          label="Next update due"
          value={incident.nextUpdateDue ? formatDateTimeWAT(incident.nextUpdateDue) : '—'}
        />
        <Fact
          label="Restoration target"
          value={incident.restorationTarget ? formatDateTimeWAT(incident.restorationTarget) : '—'}
        />
        {incident.rootCause && <Fact label="Root cause" value={incident.rootCause} />}
      </dl>

      <div>
        <h4 className="text-xs font-semibold uppercase tracking-wide text-text-muted">Timeline</h4>
        {updates.length === 0 ? (
          <p className="mt-2 text-sm text-text-muted">No updates yet.</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-3">
            {updates.map((u) => (
              <li key={u.id} className="flex gap-3 text-sm">
                <span className="w-24 shrink-0 text-text-muted">
                  {formatAuditWhen(u.observedAt ?? u.createdAt).day}{' '}
                  {formatAuditWhen(u.observedAt ?? u.createdAt).time}
                </span>
                <span className="min-w-0 break-words text-text">
                  {u.body || 'Update recorded'}
                  {u.authorName && <span className="text-text-muted"> · {u.authorName}</span>}
                  {u.customerVisible && (
                    <span className="text-text-muted"> · the customer sees this</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {canManage && isOpen && incident.status === 'reported' && (
        <div>
          <Button
            variant="secondary"
            onClick={() => setPending({ kind: 'acknowledge' })}
            disabled={anyPending}
          >
            Acknowledge
          </Button>
        </div>
      )}

      {canManage && canAssign && (
        <Block title={incident.ownerId ? 'Reassign' : 'Assign an owner'}>
          {people.length === 0 ? (
            <p className="text-sm text-text-muted">
              {candidates.isLoading
                ? 'Loading the staff on this site.'
                : 'No staff are assigned to this site yet. Assign people to it from Sites first.'}
            </p>
          ) : (
            <>
              <Select
                value={ownerId}
                onChange={(e) => setOwnerId(e.target.value)}
                aria-label="Owner"
              >
                <option value="">Choose a person</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
              <Input
                value={assignNote}
                onChange={(e) => setAssignNote(e.target.value)}
                placeholder="A note for them (optional)"
                aria-label="Note for the owner"
              />
              <div>
                <Button
                  variant="secondary"
                  icon={UserPlusIcon}
                  disabled={!ownerId || ownerId === incident.ownerId || anyPending}
                  onClick={() =>
                    setPending({
                      kind: 'assign',
                      ownerId,
                      ownerName: ownerName ?? 'the person chosen',
                      note: assignNote.trim(),
                    })
                  }
                >
                  {incident.ownerId ? 'Reassign' : 'Assign'}
                </Button>
              </div>
            </>
          )}
        </Block>
      )}

      {canManage && isOpen && (
        <Block title="Plan">
          <Input
            value={nextAction}
            onChange={(e) => setNextAction(e.target.value)}
            placeholder="Next action"
            aria-label="Next action"
          />
          <LabelledTime
            label="Next update due"
            value={nextUpdate}
            onChange={setNextUpdate}
            min={localInput(nowMs)}
          />
          <LabelledTime
            label="Restoration target"
            value={target}
            onChange={setTarget}
            min={localInput(startedMs)}
          />
          {planHasContent && planError && <p className="text-xs text-danger-600">{planError}</p>}
          <div>
            <Button
              variant="secondary"
              loading={update.isPending}
              disabled={Boolean(planError) || anyPending}
              onClick={() =>
                void perform(
                  () =>
                    update.mutateAsync({
                      id: incident.id,
                      input: {
                        nextAction:
                          nextAction.trim() && nextAction.trim() !== (incident.nextAction ?? '')
                            ? nextAction.trim()
                            : undefined,
                        nextUpdateDue: nextUpdate ? isoFromLocal(nextUpdate) : undefined,
                        restorationTarget: target ? isoFromLocal(target) : undefined,
                      },
                    }),
                  'Plan saved.',
                  () => {
                    setNextUpdate('')
                    setTarget('')
                  }
                )
              }
            >
              Save the plan
            </Button>
          </div>
        </Block>
      )}

      {canNote && (
        <Block title="Add a note">
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="An internal note. The customer does not see it."
            aria-label="Internal note"
          />
          <div>
            <Button
              variant="outline"
              loading={update.isPending}
              disabled={!note.trim() || anyPending}
              onClick={() =>
                void perform(
                  () => update.mutateAsync({ id: incident.id, input: { body: note.trim() } }),
                  'Note added.',
                  () => setNote('')
                )
              }
            >
              Add note
            </Button>
          </div>
        </Block>
      )}

      {canManage && isOpen && (
        <Block title="Update for the customer">
          {!published ? (
            <p className="text-sm text-text-muted">
              Publish the outage first. Then you can write updates the customer reads.
            </p>
          ) : (
            <>
              <Textarea
                value={customerBody}
                onChange={(e) => setCustomerBody(e.target.value)}
                placeholder="What the customer should know"
                aria-label="Update for the customer"
              />
              <div>
                <Button
                  variant="outline"
                  loading={update.isPending}
                  disabled={!customerBody.trim() || anyPending}
                  onClick={() =>
                    void perform(
                      () =>
                        update.mutateAsync({
                          id: incident.id,
                          input: { body: customerBody.trim(), customerVisible: true },
                        }),
                      'Update sent to the customer.',
                      () => setCustomerBody('')
                    )
                  }
                >
                  Send update
                </Button>
              </div>
            </>
          )}
        </Block>
      )}

      {canManage && isOpen && !published && (
        <div>
          <Button
            variant="outline"
            icon={MegaphoneIcon}
            onClick={() => setPending({ kind: 'publish' })}
            disabled={anyPending}
          >
            Publish to the customer
          </Button>
        </div>
      )}

      {canRestore && (
        <Block title="Record restoration">
          <LabelledTime
            label="When did power come back?"
            value={restoreAt}
            onChange={setRestoreAt}
            min={localInput(startedMs)}
            max={localInput(nowMs)}
          />
          <Input
            value={restoreNote}
            onChange={(e) => setRestoreNote(e.target.value)}
            placeholder="A note (optional)"
            aria-label="Restoration note"
          />
          {restoreError && <p className="text-xs text-danger-600">{restoreError}</p>}
          <div>
            <Button
              variant="success"
              icon={CheckCircleIcon}
              disabled={Boolean(restoreError) || anyPending}
              onClick={() =>
                setPending({
                  kind: 'restore',
                  atIso: isoFromLocal(restoreAt),
                  note: restoreNote.trim(),
                })
              }
            >
              Record restoration
            </Button>
          </div>
        </Block>
      )}

      {canManage && incident.status === 'restored' && (
        <Block title="Verify restoration">
          <Textarea
            value={verifyNote}
            onChange={(e) => setVerifyNote(e.target.value)}
            placeholder="What was observed that confirms power is back?"
            aria-label="Verification note"
            disabled={isRestorer}
          />
          <LabelledTime
            label="When did you observe it?"
            value={verifyAt}
            onChange={setVerifyAt}
            min={
              incident.restoredAt ? localInput(new Date(incident.restoredAt).getTime()) : undefined
            }
            max={localInput(nowMs)}
            disabled={isRestorer}
          />
          {(isRestorer || verifyNote.trim()) && verifyError && (
            <p className="text-xs text-danger-600">{verifyError}</p>
          )}
          <div>
            <Button
              variant="success"
              icon={CheckCircleIcon}
              disabled={Boolean(verifyError) || anyPending}
              onClick={() =>
                setPending({
                  kind: 'verify',
                  atIso: isoFromLocal(verifyAt),
                  note: verifyNote.trim(),
                })
              }
            >
              Mark verified
            </Button>
          </div>
        </Block>
      )}

      {canManage && incident.status === 'verified' && (
        <Block title="Close the incident">
          {!published && (
            <p className="text-xs text-warning-700">
              Not published yet. A closed incident cannot be published afterwards, so publish it
              first if the customer should see it.
            </p>
          )}
          <Textarea
            value={rootCause}
            onChange={(e) => setRootCause(e.target.value)}
            placeholder="Root cause"
            aria-label="Root cause"
          />
          <div>
            <Button
              disabled={rootCause.trim().length < 1 || anyPending}
              onClick={() => setPending({ kind: 'close', rootCause: rootCause.trim() })}
            >
              Close incident
            </Button>
          </div>
        </Block>
      )}

      <ConfirmDialog
        open={Boolean(pending)}
        title={pending ? CONFIRM_COPY[pending.kind].title : ''}
        description={pending ? CONFIRM_COPY[pending.kind].description : undefined}
        body={<ConfirmSummary title={incident.title} meta={`${incident.ref} · ${site.siteName}`} />}
        confirmLabel={pending ? CONFIRM_COPY[pending.kind].label : 'Confirm'}
        tone={pending ? CONFIRM_COPY[pending.kind].tone : 'info'}
        icon={CheckCircleIcon}
        pending={anyPending}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
    </div>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 px-4 py-3">
      <dt className="shrink-0 text-text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-right font-medium text-text">{value}</dd>
    </div>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface-subtle p-4">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-text-muted">{title}</h4>
      {children}
    </div>
  )
}

function LabelledTime({
  label,
  value,
  onChange,
  min,
  max,
  disabled,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  min?: string
  max?: string
  disabled?: boolean
}) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium text-text">
      {label}
      <Input
        type="datetime-local"
        value={value}
        min={min}
        max={max}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}
