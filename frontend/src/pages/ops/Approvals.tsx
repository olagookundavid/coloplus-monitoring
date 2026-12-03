import { useMemo, useState } from 'react'
import {
  ArrowUturnLeftIcon,
  CheckCircleIcon,
  ExclamationTriangleIcon,
} from '@heroicons/react/24/outline'

import {
  DashboardPageHeader,
  MaintenanceDecisionCard,
  RegistryEntryDecisionCard,
  ReportSourceBadge,
  RestorationDecisionCard,
  type DecisionOutcome,
} from '../../components/dashboard'
import { SkeletonDetailPane, SkeletonListItems } from '../../components/skeletons'
import {
  AlertBanner,
  Button,
  CalculationDetails,
  ConfirmDialog,
  ConfirmSummary,
  Select,
  StatusBadge,
  Tabs,
  Textarea,
  type CalculationDetailRow,
} from '../../components/ui'
import { useAuth } from '../../contexts'
import {
  useAdminReports,
  useApprovals,
  useApproveReportMutation,
  usePermissions,
  useRefreshApprovals,
  useRejectReportMutation,
  useReportDetail,
} from '../../hooks'
import { AuthApiError } from '../../services'
import {
  APPROVAL_KIND_BADGES,
  APPROVAL_KIND_LABELS,
  APPROVAL_KINDS,
  APPROVAL_LIST_LIMIT,
  type ApprovalItem,
  type ApprovalKind,
  type DailyReport,
  type ReportDetail,
  type ReportStatus,
} from '../../types'
import { formatAge, formatDateTimeWAT, nameOrId, toast } from '../../utils'

const NO_REPORTS: DailyReport[] = []
const NO_ITEMS: ApprovalItem[] = []

type TypeFilter = 'all' | 'publication' | 'correction'
type KindFilter = 'all' | ApprovalKind
type PendingAction = { kind: 'approve' | 'reject'; report: DailyReport }

// A report or a correction opens the report review below; every other kind has
// its own decision card.
function isReportKind(kind: ApprovalKind): boolean {
  return kind === 'daily_report' || kind === 'report_correction'
}

// Which permission lets a person decide each kind. Only used so a tab for a kind
// the person can decide shows even while nothing of that kind is waiting.
const KIND_PERMISSION: Record<ApprovalKind, string> = {
  daily_report: 'reports.review',
  report_correction: 'reports.review',
  registry_entry: 'registry.approve',
  restoration: 'incidents.manage',
  maintenance: 'maintenance.approve',
}

function itemKey(item: Pick<ApprovalItem, 'kind' | 'id'>): string {
  return `${item.kind}:${item.id}`
}

// "Correction" has no separate backend workflow -- it's a report whose
// supersedes_id is set (backend/internal/services/reports.go review()),
// same convention Overview.tsx's approvals preview already uses.
function isCorrection(report: DailyReport): boolean {
  return Boolean(report.supersedesId)
}

function formatPct(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${value.toFixed(1)}%`
}

export function Approvals() {
  const { user } = useAuth()
  const { can } = usePermissions()
  const canReview = can('reports.review')
  const refreshInbox = useRefreshApprovals()

  const inboxQuery = useApprovals()
  // Days the registry closed by itself need no second person, so only reports
  // typed by hand are decided and listed here.
  const approvedQuery = useAdminReports('approved', 'manual')
  const returnedQuery = useAdminReports('rejected', 'manual')

  const [statusTab, setStatusTab] = useState<ReportStatus>('submitted')
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all')
  const [kindFilter, setKindFilter] = useState<KindFilter>('all')
  const [siteFilter, setSiteFilter] = useState('')
  // History tabs pick a report by id; the inbox picks an item by kind and id.
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [comment, setComment] = useState('')
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)

  const inboxMode = statusTab === 'submitted'
  const items = inboxQuery.data?.items ?? NO_ITEMS
  const inboxTotal = inboxQuery.data?.total ?? 0

  const counts = useMemo(() => {
    const out: Record<string, number> = {}
    for (const item of items) out[item.kind] = (out[item.kind] ?? 0) + 1
    return out
  }, [items])
  // A tab for each kind that has something waiting, or that this person decides.
  const visibleKinds = APPROVAL_KINDS.filter((k) => (counts[k] ?? 0) > 0 || can(KIND_PERMISSION[k]))

  const sites = useMemo(() => {
    const seen = new Map<string, string>()
    for (const item of items) seen.set(item.siteId, nameOrId(item.siteName, item.siteId))
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [items])

  const filteredItems = useMemo(
    () =>
      items.filter(
        (item) =>
          (kindFilter === 'all' || item.kind === kindFilter) &&
          (!siteFilter || item.siteId === siteFilter)
      ),
    [items, kindFilter, siteFilter]
  )
  // An item someone else decided meanwhile drops out of the list on refresh; the
  // detail pane then goes back to "select an item".
  const selectedItem = inboxMode ? items.find((i) => itemKey(i) === selectedKey) : undefined

  const historyQuery = statusTab === 'approved' ? approvedQuery : returnedQuery
  const reports = !inboxMode ? (historyQuery.data?.reports ?? NO_REPORTS) : NO_REPORTS

  const filteredReports = useMemo(() => {
    if (typeFilter === 'all') return reports
    if (typeFilter === 'correction') return reports.filter(isCorrection)
    return reports.filter((r) => !isCorrection(r))
  }, [reports, typeFilter])

  function selectStatusTab(status: ReportStatus) {
    setStatusTab(status)
    setSelectedReportId(null)
    setSelectedKey(null)
    setComment('')
  }

  function selectReport(id: string) {
    setSelectedReportId(id)
    setComment('')
  }

  function selectItem(item: ApprovalItem) {
    setSelectedKey(itemKey(item))
    setComment('')
  }

  // The report open in the review pane: from the inbox item, or the history list.
  const activeReportId = inboxMode
    ? selectedItem && isReportKind(selectedItem.kind)
      ? selectedItem.id
      : null
    : selectedReportId

  const detailQuery = useReportDetail(activeReportId)
  const detail = detailQuery.data
  const supersededQuery = useReportDetail(detail?.report.supersedesId)
  const superseded = detail && isCorrection(detail.report) ? supersededQuery.data : undefined

  const approveMutation = useApproveReportMutation()
  const rejectMutation = useRejectReportMutation()
  const mutationPending = approveMutation.isPending || rejectMutation.isPending

  const isSelfSubmitted = Boolean(
    (detail && user && detail.report.authorId === user.id) || selectedItem?.canDecide === false
  )
  const isPendingReport = detail?.report.status === 'submitted'
  const actionsEnabled = Boolean(detail) && isPendingReport && canReview && !isSelfSubmitted
  const trimmedComment = comment.trim()
  const canReturn = actionsEnabled && trimmedComment.length > 0

  function requestApprove() {
    if (!detail) return
    setPendingAction({ kind: 'approve', report: detail.report })
  }

  function requestReject() {
    if (!detail || trimmedComment.length === 0) return
    setPendingAction({ kind: 'reject', report: detail.report })
  }

  function afterDecision(outcome: DecisionOutcome) {
    refreshInbox()
    if (outcome !== 'failed') {
      setSelectedKey(null)
      setSelectedReportId(null)
      setComment('')
    }
  }

  function handleConfirm() {
    if (!pendingAction || mutationPending) return
    const { kind, report } = pendingAction
    const onSettled = {
      onSuccess: () => {
        toast.success(
          kind === 'approve'
            ? 'Approved — now visible to the customer.'
            : 'Returned to the reporter.'
        )
        setPendingAction(null)
        afterDecision('done')
      },
      onError: (error: unknown) => {
        const stale =
          error instanceof AuthApiError && (error.status === 404 || error.status === 409)
        toast.error(
          stale
            ? 'Someone else already decided this record, or it changed. The list has been refreshed.'
            : error instanceof Error
              ? error.message
              : kind === 'approve'
                ? 'Could not approve this record.'
                : 'Could not return this record.'
        )
        setPendingAction(null)
        afterDecision(stale ? 'stale' : 'failed')
      },
    }
    if (kind === 'approve') {
      approveMutation.mutate({ id: report.id, comment: trimmedComment || undefined }, onSettled)
    } else {
      rejectMutation.mutate({ id: report.id, reason: trimmedComment }, onSettled)
    }
  }

  const selectedOther = selectedItem && !isReportKind(selectedItem.kind) ? selectedItem : undefined
  const detailOpen = inboxMode ? Boolean(selectedItem) : Boolean(selectedReportId)

  return (
    <div className="flex flex-col gap-6">
      <DashboardPageHeader
        title="Approvals"
        subtitle="Everything that needs a second person's decision: reports, corrections, late registry entries, restorations and planned maintenance."
      />

      <Tabs<ReportStatus>
        aria-label="Filter by status"
        items={[
          { value: 'submitted', label: `Waiting for a decision (${inboxTotal})` },
          { value: 'approved', label: `Reports approved (${approvedQuery.data?.total ?? 0})` },
          { value: 'rejected', label: `Reports returned (${returnedQuery.data?.total ?? 0})` },
        ]}
        value={statusTab}
        onChange={selectStatusTab}
      />

      {inboxMode && inboxQuery.isError && (
        <AlertBanner
          tone="warning"
          icon={ExclamationTriangleIcon}
          title="Could not load what is waiting for you."
          description="Try refreshing the page. Nothing has been decided."
        />
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="flex min-w-0 flex-col gap-3 lg:col-span-2">
          {inboxMode ? (
            <>
              <Tabs<KindFilter>
                aria-label="Filter by kind"
                items={[
                  { value: 'all', label: `All (${items.length})` },
                  ...visibleKinds.map((k) => ({
                    value: k as KindFilter,
                    label: `${APPROVAL_KIND_LABELS[k]} (${counts[k] ?? 0})`,
                  })),
                ]}
                value={kindFilter}
                onChange={setKindFilter}
              />
              {sites.length > 1 && (
                <Select
                  value={siteFilter}
                  onChange={(event) => setSiteFilter(event.target.value)}
                  aria-label="Filter by site"
                >
                  <option value="">All sites</option>
                  {sites.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </Select>
              )}
              {inboxTotal >= APPROVAL_LIST_LIMIT && (
                <p className="text-xs text-text-muted">
                  Showing the oldest {APPROVAL_LIST_LIMIT}. Decide some to see the rest.
                </p>
              )}
            </>
          ) : (
            <Tabs<TypeFilter>
              aria-label="Filter by type"
              items={[
                { value: 'all', label: 'All' },
                { value: 'publication', label: 'Publication' },
                { value: 'correction', label: 'Correction' },
              ]}
              value={typeFilter}
              onChange={setTypeFilter}
            />
          )}

          <ul className="flex flex-col gap-2">
            {inboxMode ? (
              inboxQuery.isLoading ? (
                <SkeletonListItems count={5} />
              ) : filteredItems.length === 0 ? (
                <li className="rounded-lg border border-border bg-surface p-4 text-sm text-text-muted">
                  {items.length === 0 ? (
                    <>
                      <span className="font-medium text-text">Nothing is waiting for you.</span> New
                      requests from other people appear here.
                    </>
                  ) : (
                    'Nothing matches this filter.'
                  )}
                </li>
              ) : (
                filteredItems.map((item) => {
                  const selected = itemKey(item) === selectedKey
                  return (
                    <li key={itemKey(item)}>
                      <button
                        type="button"
                        onClick={() => selectItem(item)}
                        className={`min-h-11 w-full min-w-0 rounded-lg border p-4 text-left transition-colors ${
                          selected
                            ? 'border-primary bg-primary-soft'
                            : 'border-border bg-surface hover:bg-surface-subtle'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <StatusBadge
                              label={APPROVAL_KIND_BADGES[item.kind]}
                              tone={item.kind === 'report_correction' ? 'warning' : 'info'}
                            />
                            {!item.canDecide && (
                              <StatusBadge label="You made this" tone="neutral" />
                            )}
                          </span>
                          <span className="shrink-0 text-xs text-text-muted">
                            {formatAge(item.at)}
                          </span>
                        </div>
                        <p className="mt-2 break-words font-medium text-text">{item.title}</p>
                        <p className="break-words text-sm text-text-muted">
                          {nameOrId(item.siteName, item.siteId)}
                          {item.byName && <> · {item.byName}</>}
                        </p>
                      </button>
                    </li>
                  )
                })
              )
            ) : historyQuery.isLoading ? (
              <SkeletonListItems count={5} />
            ) : filteredReports.length === 0 ? (
              <li className="rounded-lg border border-border bg-surface p-4 text-sm text-text-muted">
                Nothing here.
              </li>
            ) : (
              filteredReports.map((report) => {
                const correction = isCorrection(report)
                const selected = report.id === selectedReportId
                return (
                  <li key={report.id}>
                    <button
                      type="button"
                      onClick={() => selectReport(report.id)}
                      className={`min-h-11 w-full min-w-0 rounded-lg border p-4 text-left transition-colors ${
                        selected
                          ? 'border-primary bg-primary-soft'
                          : 'border-border bg-surface hover:bg-surface-subtle'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <StatusBadge
                            label={correction ? 'Correction' : 'Publication'}
                            tone={correction ? 'warning' : 'info'}
                          />
                          <ReportSourceBadge source={report.source} />
                        </span>
                        <span className="shrink-0 text-xs text-text-muted">
                          {formatAge(report.submittedAt)}
                        </span>
                      </div>
                      <p className="mt-2 break-words font-medium text-text">
                        {nameOrId(report.siteName, report.siteId)} · {report.reportDate}
                      </p>
                      <p className="break-words text-sm text-text-muted">
                        {nameOrId(report.authorName, report.authorId)}
                      </p>
                    </button>
                  </li>
                )
              })
            )}
          </ul>
        </div>

        <div className="min-w-0 lg:col-span-3">
          {!detailOpen ? (
            <div className="flex min-h-48 flex-col items-center justify-center rounded-lg border border-dashed border-border p-8 text-center text-sm text-text-muted">
              {inboxMode
                ? 'Select an item to look at it and decide.'
                : 'Select a request to review it.'}
            </div>
          ) : selectedOther?.kind === 'registry_entry' ? (
            <RegistryEntryDecisionCard
              key={itemKey(selectedOther)}
              item={selectedOther}
              onDecided={afterDecision}
            />
          ) : selectedOther?.kind === 'maintenance' ? (
            <MaintenanceDecisionCard
              key={itemKey(selectedOther)}
              item={selectedOther}
              onDecided={afterDecision}
            />
          ) : selectedOther?.kind === 'restoration' ? (
            <RestorationDecisionCard key={itemKey(selectedOther)} item={selectedOther} />
          ) : detailQuery.isError ? (
            <AlertBanner
              tone="warning"
              icon={ExclamationTriangleIcon}
              title="Could not open this report."
              description="It may have been decided or removed. The list is refreshing."
              action={{ label: 'Refresh', onClick: refreshInbox }}
            />
          ) : detailQuery.isLoading || !detail ? (
            <SkeletonDetailPane />
          ) : (
            <DetailCard
              detail={detail}
              superseded={superseded}
              isSelfSubmitted={isSelfSubmitted}
              canReview={canReview}
              actionsEnabled={actionsEnabled}
              canReturn={canReturn}
              comment={comment}
              onCommentChange={setComment}
              onApprove={requestApprove}
              onReject={requestReject}
            />
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingAction)}
        title={pendingAction?.kind === 'approve' ? 'Approve this record?' : 'Return this record?'}
        description={
          pendingAction?.kind === 'approve'
            ? isCorrection(pendingAction.report)
              ? 'This approves the correction and supersedes the original record.'
              : 'This publishes the record to the customer.'
            : 'This sends the record back to the reporter with your comment.'
        }
        body={
          pendingAction && (
            <ConfirmSummary
              title={`${nameOrId(pendingAction.report.siteName, pendingAction.report.siteId)} · ${pendingAction.report.reportDate}`}
              meta={isCorrection(pendingAction.report) ? 'Correction' : 'Publication'}
            />
          )
        }
        confirmLabel={pendingAction?.kind === 'approve' ? 'Approve' : 'Return'}
        tone={pendingAction?.kind === 'approve' ? 'success' : 'warning'}
        icon={pendingAction?.kind === 'approve' ? CheckCircleIcon : ArrowUturnLeftIcon}
        pending={mutationPending}
        onConfirm={handleConfirm}
        onCancel={() => setPendingAction(null)}
      />
    </div>
  )
}

interface DetailCardProps {
  detail: ReportDetail
  superseded?: ReportDetail
  isSelfSubmitted: boolean
  canReview: boolean
  actionsEnabled: boolean
  canReturn: boolean
  comment: string
  onCommentChange: (value: string) => void
  onApprove: () => void
  onReject: () => void
}

function DetailCard({
  detail,
  superseded,
  isSelfSubmitted,
  canReview,
  actionsEnabled,
  canReturn,
  comment,
  onCommentChange,
  onApprove,
  onReject,
}: DetailCardProps) {
  const { report, summary, calculation, openDisputes } = detail
  const correction = isCorrection(report)
  const isPending = report.status === 'submitted'

  const calculationRows: CalculationDetailRow[] = [
    {
      label: 'Input report',
      value: `${calculation.inputReportId} · rev ${calculation.inputRevision}`,
    },
    { label: 'Window', value: `${calculation.windowStart} – ${calculation.windowEnd}` },
    { label: 'Computed', value: formatDateTimeWAT(calculation.computedAt) },
  ]

  return (
    <div className="flex flex-col gap-5 rounded-lg border border-border bg-surface p-5 sm:p-6">
      <div>
        <span className="flex flex-wrap items-center gap-1.5">
          <StatusBadge
            label={correction ? 'Correction' : 'Publication'}
            tone={correction ? 'warning' : 'info'}
          />
          <ReportSourceBadge source={report.source} />
        </span>
        <h2 className="mt-2 text-lg font-bold text-text">
          {nameOrId(report.siteName, report.siteId)} · {report.reportDate}
        </h2>
        <p className="text-sm text-text-muted">Revision {report.revision}</p>
      </div>

      {isSelfSubmitted && (
        <AlertBanner
          tone="warning"
          icon={ExclamationTriangleIcon}
          title="You submitted this record, so another approver must review it."
        />
      )}
      {!isSelfSubmitted && !canReview && (
        <p className="text-xs text-text-muted">
          For visibility only — your account doesn't hold report-review access.
        </p>
      )}

      <div>
        <h3 className="text-sm font-semibold text-text">
          {correction ? 'What changed' : "What's being published"}
        </h3>
        <dl className="mt-2 divide-y divide-border rounded-lg border border-border">
          {correction ? (
            <>
              <DiffRow
                label="Outage minutes"
                before={superseded?.summary.outageMinutes}
                after={summary.outageMinutes}
              />
              <DiffRow
                label="Served minutes"
                before={superseded?.summary.servedMinutes}
                after={summary.servedMinutes}
              />
              <DiffRow
                label="Coverage"
                before={formatPct(superseded?.summary.coveragePct)}
                after={formatPct(summary.coveragePct)}
              />
              <DiffRow
                label="Reported availability"
                before={formatPct(superseded?.summary.reportedAvailabilityPct)}
                after={formatPct(summary.reportedAvailabilityPct)}
              />
              <FactRow label="Reason for correction" value={report.correctionReason || '—'} />
            </>
          ) : (
            <>
              <FactRow label="Eligible minutes" value={String(summary.eligibleMinutes)} />
              <FactRow label="Served minutes" value={String(summary.servedMinutes)} />
              <FactRow label="Outage minutes" value={String(summary.outageMinutes)} />
              <FactRow label="Coverage" value={formatPct(summary.coveragePct)} />
              <FactRow
                label="Reported availability"
                value={formatPct(summary.reportedAvailabilityPct)}
              />
              {report.notes && <FactRow label="Notes" value={report.notes} />}
            </>
          )}
        </dl>
        <CalculationDetails
          className="mt-3"
          formula={calculation.formula}
          formulaVersion={calculation.version}
          explanation={calculation.explanation}
          rows={calculationRows}
          warnings={calculation.warnings}
        />
      </div>

      <div>
        <h3 className="text-sm font-semibold text-text">Record facts</h3>
        <dl className="mt-2 divide-y divide-border rounded-lg border border-border">
          <FactRow label="Open disputes on this revision" value={String(openDisputes)} />
          {correction && (
            <>
              <FactRow
                label="Supersedes"
                value={
                  superseded
                    ? `${superseded.report.reportDate} · revision ${superseded.report.revision}`
                    : (report.supersedesLabel ?? report.supersedesId ?? '—')
                }
              />
              {superseded && (
                <FactRow
                  label="Open disputes on the original"
                  value={String(superseded.openDisputes)}
                />
              )}
            </>
          )}
        </dl>
      </div>

      <div>
        <h3 className="text-sm font-semibold text-text">Approval trail</h3>
        <ul className="mt-2 flex flex-col gap-2 text-sm">
          <li>
            <span className="font-medium text-text">Submitted</span>
            <span className="text-text-muted">
              {' '}
              · {nameOrId(report.authorName, report.authorId)}
            </span>
            {report.submittedAt && (
              <span className="text-text-muted"> · {formatDateTimeWAT(report.submittedAt)}</span>
            )}
            {report.lateReason && (
              <p className="mt-1 text-text-muted">
                Late submission &mdash; &ldquo;{report.lateReason}&rdquo;
              </p>
            )}
          </li>
          {!isPending && (
            <li>
              <span className="font-medium text-text">
                {report.status === 'approved' ? 'Approved' : 'Returned'}
              </span>
              <span className="text-text-muted">
                {' '}
                · {report.reviewerId ? nameOrId(report.reviewerName, report.reviewerId) : '—'}
              </span>
              {report.reviewedAt && (
                <span className="text-text-muted"> · {formatDateTimeWAT(report.reviewedAt)}</span>
              )}
              {report.reviewComment && (
                <p className="mt-1 text-text-muted">&ldquo;{report.reviewComment}&rdquo;</p>
              )}
            </li>
          )}
        </ul>
      </div>

      {isPending && (
        <div className="flex flex-col gap-3 border-t border-border pt-5">
          <div>
            <label htmlFor="approval-comment" className="text-sm font-medium text-text">
              Comment
            </label>
            <p className="text-xs text-text-muted">Required when returning</p>
            <Textarea
              id="approval-comment"
              className="mt-1.5"
              value={comment}
              onChange={(event) => onCommentChange(event.target.value)}
              disabled={!actionsEnabled}
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <Button
              variant="success"
              icon={CheckCircleIcon}
              onClick={onApprove}
              disabled={!actionsEnabled}
            >
              Approve
            </Button>
            <Button
              variant="outline"
              icon={ArrowUturnLeftIcon}
              onClick={onReject}
              disabled={!canReturn}
            >
              Return for correction
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

function DiffRow({
  label,
  before,
  after,
}: {
  label: string
  before?: number | string
  after: number | string
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
      <dt className="text-text-muted">{label}</dt>
      <dd className="flex items-center gap-2">
        <span className="text-text-muted line-through">{before ?? '—'}</span>
        <span className="font-medium text-text">{after}</span>
      </dd>
    </div>
  )
}

function FactRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
      <dt className="text-text-muted">{label}</dt>
      <dd className="max-w-[60%] text-right font-medium text-text">{value}</dd>
    </div>
  )
}
