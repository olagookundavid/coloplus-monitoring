import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CheckCircleIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'

import {
  DashboardPageHeader,
  RegistryDayNotice,
  RegistryReportPeriods,
  ReportSourceBadge,
} from '../../components/dashboard'
import { SkeletonDetailPane, SkeletonListItems } from '../../components/skeletons'
import {
  AlertBanner,
  AttachmentList,
  Button,
  Field,
  FileDropZone,
  Input,
  SegmentedToggle,
  Spinner,
  StatusBadge,
  Tabs,
  Textarea,
} from '../../components/ui'
import {
  useAttachments,
  useDailyReportForm,
  useMySites,
  useReportsOnDate,
  useSiteOperations,
} from '../../hooks'
import type { DailyReport, MySiteRow, PowerStatus, ReportStatusSummary } from '../../types'
import { shiftDate, statusLabel, watToday } from '../../utils'
import type { DailyReportPanelMode } from '../../components/dashboard'

const NO_SITES: MySiteRow[] = []

function formatReportDateLabel(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

type ReportDay = 'today' | 'yesterday'

// What the chosen day's report looks like for each site. Today comes with the
// site list; yesterday comes from the reports listed for that date (the latest
// revision that has not been replaced).
function modeFor(status?: ReportStatusSummary): DailyReportPanelMode {
  if (!status) return 'create'
  return status.status === 'draft' || status.status === 'rejected' ? 'edit' : 'view'
}

function latestPerSite(reports: DailyReport[]): Map<string, ReportStatusSummary> {
  const best = new Map<string, DailyReport>()
  for (const report of reports) {
    if (report.status === 'superseded') continue
    const current = best.get(report.siteId)
    if (!current || report.revision > current.revision) best.set(report.siteId, report)
  }
  return new Map(
    [...best.entries()].map(([siteId, report]) => [
      siteId,
      {
        reportId: report.id,
        status: report.status,
        rowVersion: report.rowVersion,
        reviewComment: report.reviewComment,
      },
    ])
  )
}

// The site that most needs attention: never-reported first, then a saved draft,
// then a returned report, else whatever's first.
function pickDefaultSite(
  sites: MySiteRow[],
  statusOf: (site: MySiteRow) => ReportStatusSummary | undefined
): MySiteRow | null {
  return (
    sites.find((s) => !statusOf(s)) ??
    sites.find((s) => statusOf(s)?.status === 'draft') ??
    sites.find((s) => statusOf(s)?.status === 'rejected') ??
    sites[0] ??
    null
  )
}

interface DailyReportDetailPaneProps {
  site: MySiteRow
  reportDate: string
  /** The chosen day's report for this site, if there is one. */
  status?: ReportStatusSummary
}

// Keyed by site id from the parent, so switching the selected site always
// mounts a fresh instance -- useDailyReportForm's internal state (the form
// fields, the "initialized" flag) must reset per site, not persist across a
// live switch the way it never needs to inside DailyReportPanel (there, the
// panel is always closed before another site can be opened).
function DailyReportDetailPane({
  site,
  reportDate,
  status: reportStatus,
}: DailyReportDetailPaneProps) {
  const mode = modeFor(reportStatus)
  const {
    detailQuery,
    report,
    powerStatus,
    setPowerStatus,
    generatorHours,
    setGeneratorHours,
    outageReason,
    setOutageReason,
    notes,
    setNotes,
    error,
    submitting,
    readOnly,
    needsLateReason,
    lateReason,
    setLateReason,
    handleSaveDraft,
    handleSubmit,
    isRegistry,
    hasOutage,
    registryRefusal,
    fillFromRegistry,
    filling,
  } = useDailyReportForm({ site, reportDate, reportId: reportStatus?.reportId, mode })

  // A day with no report yet on a site whose registry has started: the report is
  // filled from the registry, never typed. Asked up front so nobody types a form
  // the API would refuse; the API's 409 is still handled if this is not known yet.
  const operationsQuery = useSiteOperations(site.siteId, !reportStatus)
  const startedOn = operationsQuery.data?.registryStartedOn
  const registryDay = !reportStatus && Boolean(startedOn && startedOn <= reportDate)

  const isOutage = isRegistry ? hasOutage : powerStatus === 'outage'
  const generatorStep = isOutage ? 3 : 2
  const notesStep = isOutage ? 4 : 3
  const notesLabel = isRegistry ? 'Notes' : `${notesStep}. Notes`

  const status = report?.status ?? reportStatus?.status
  const frozen = status === 'approved' || status === 'superseded'
  const canAttachEvidence = Boolean(report?.id) && !readOnly && !frozen
  const attachmentsQuery = useAttachments('report', report?.id)
  const subtitle = [site.siteType, site.generatorCapacity].filter(Boolean).join(' · ')
  const { label, tone } = statusLabel(reportStatus?.status)
  const showFillNotice = !report && (registryDay || registryRefusal !== null)

  return (
    <div className="flex flex-col gap-5 rounded-lg border border-border bg-surface p-5 sm:p-6">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm text-text-muted">{formatReportDateLabel(reportDate)}</p>
          <h2 className="mt-1 truncate text-xl font-bold text-text">
            {site.customerSiteCode} · {site.name}
          </h2>
          {subtitle && <p className="mt-1 text-sm text-text-muted">{subtitle}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <StatusBadge label={label} tone={tone} />
          <ReportSourceBadge source={report?.source} />
        </div>
      </div>

      {detailQuery.isLoading ? (
        <Spinner className="h-6 w-6" />
      ) : (
        <>
          {status === 'rejected' && (
            <AlertBanner
              tone="warning"
              icon={ExclamationTriangleIcon}
              title="Reviewer note:"
              description={report?.reviewComment || 'A reason was not given.'}
            />
          )}
          {status === 'submitted' && (
            <AlertBanner
              tone="success"
              icon={CheckCircleIcon}
              title="Submitted. Waiting for supervisor review."
            />
          )}

          {error && <p className="text-sm text-danger">{error}</p>}

          {showFillNotice ? (
            <RegistryDayNotice
              message={registryRefusal}
              onFill={fillFromRegistry}
              filling={filling}
            />
          ) : isRegistry && report ? (
            <>
              <RegistryReportPeriods report={report} reportDate={reportDate} />
              {hasOutage && (
                <Field
                  label="Reason for outage"
                  htmlFor="daily-outage-reason"
                  hint="Required to submit a day with an outage."
                >
                  <Textarea
                    id="daily-outage-reason"
                    value={outageReason}
                    onChange={(event) => setOutageReason(event.target.value)}
                    disabled={readOnly}
                  />
                </Field>
              )}
            </>
          ) : (
            <>
              <Field label="1. Grid power today">
                <SegmentedToggle<PowerStatus>
                  aria-label="Grid power today"
                  value={powerStatus}
                  onChange={setPowerStatus}
                  disabled={readOnly}
                  options={[
                    { value: 'served', label: 'Power on all day' },
                    { value: 'outage', label: 'Had an outage' },
                  ]}
                />
              </Field>

              {isOutage && (
                <Field
                  label="2. Reason for outage"
                  htmlFor="daily-outage-reason"
                  hint="Required to submit a day with an outage."
                >
                  <Textarea
                    id="daily-outage-reason"
                    value={outageReason}
                    onChange={(event) => setOutageReason(event.target.value)}
                    disabled={readOnly}
                  />
                </Field>
              )}

              <Field
                label={`${generatorStep}. Generator runtime (hours)`}
                htmlFor="daily-generator-hours"
                hint="Fuel use is estimated from this and shown to the customer as an estimate."
              >
                <Input
                  id="daily-generator-hours"
                  type="number"
                  min={0}
                  max={24}
                  step={0.5}
                  inputMode="decimal"
                  placeholder="0 if the generator did not run"
                  value={generatorHours}
                  onChange={(event) => setGeneratorHours(event.target.value)}
                  disabled={readOnly}
                />
              </Field>
            </>
          )}

          {!showFillNotice && (
            <>
              <Field label={notesLabel} htmlFor="daily-report-notes" hint="(optional)">
                <Textarea
                  id="daily-report-notes"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  disabled={readOnly}
                />
              </Field>

              {needsLateReason && (
                <Field
                  label="Reason for late submission"
                  htmlFor="daily-late-reason"
                  hint="This report is later than your site's freshness window allows."
                >
                  <Textarea
                    id="daily-late-reason"
                    value={lateReason}
                    onChange={(event) => setLateReason(event.target.value)}
                    disabled={readOnly}
                  />
                </Field>
              )}

              <Field label="Evidence" hint="A meter photo or similar. Internal to Coloplus only.">
                {report?.id ? (
                  <div className="flex flex-col gap-3">
                    <AttachmentList
                      attachments={attachmentsQuery.data ?? []}
                      loading={attachmentsQuery.isLoading}
                      emptyMessage="No evidence attached yet."
                    />
                    {canAttachEvidence && (
                      <FileDropZone ownerType="report" ownerId={report.id} isStaff />
                    )}
                    {frozen && (
                      <p className="text-xs text-text-muted">
                        This report is {status}; no more evidence can be added.
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-text-muted">Save a draft first to attach evidence.</p>
                )}
              </Field>

              {status !== 'approved' && !isRegistry && (
                <div className="rounded-lg border border-border bg-surface-subtle p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
                    Before you submit
                  </p>
                  <p className="mt-2 inline-flex items-center gap-1.5 text-sm text-text">
                    {generatorHours.trim() ? (
                      <CheckCircleIcon
                        className="h-4 w-4 shrink-0 text-primary-600"
                        aria-hidden="true"
                      />
                    ) : (
                      <ExclamationTriangleIcon
                        className="h-4 w-4 shrink-0 text-warning-700"
                        aria-hidden="true"
                      />
                    )}
                    Generator runtime entered (0 if none)
                  </p>
                </div>
              )}

              <div className="flex flex-col gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
                <Button
                  variant="secondary"
                  onClick={handleSaveDraft}
                  loading={submitting === 'draft'}
                  disabled={readOnly || submitting !== null}
                >
                  Save draft
                </Button>
                <Button
                  onClick={handleSubmit}
                  loading={submitting === 'submit'}
                  disabled={readOnly || submitting !== null}
                >
                  Submit report
                </Button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}

export function DailyReports() {
  const [searchParams] = useSearchParams()
  const mySitesQuery = useMySites()
  const sites = mySitesQuery.data?.sites ?? NO_SITES
  const today = mySitesQuery.data?.date ?? watToday()
  const yesterday = shiftDate(today, -1)

  // "?day=yesterday&site=..." is how the registry's "ready to check" banner and
  // "Fill from registry" button arrive here.
  const [day, setDay] = useState<ReportDay>(
    searchParams.get('day') === 'yesterday' ? 'yesterday' : 'today'
  )
  const reportDate = day === 'today' ? today : yesterday
  const yesterdayQuery = useReportsOnDate(yesterday, day === 'yesterday')
  const yesterdayStatuses = useMemo(
    () => latestPerSite(yesterdayQuery.data?.reports ?? []),
    [yesterdayQuery.data]
  )
  const statusOf = (site: MySiteRow): ReportStatusSummary | undefined =>
    day === 'today' ? site.todayStatus : yesterdayStatuses.get(site.siteId)

  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('site'))
  const defaultSite = pickDefaultSite(sites, statusOf)
  const selectedSite = sites.find((s) => s.siteId === selectedId) ?? defaultSite
  const loadingDay = mySitesQuery.isLoading || (day === 'yesterday' && yesterdayQuery.isLoading)

  const submittedCount = sites.filter((s) => {
    const status = statusOf(s)?.status
    return status === 'submitted' || status === 'approved'
  }).length

  return (
    <div className="flex flex-col gap-6">
      <DashboardPageHeader
        title="Daily reports"
        subtitle="Report what happened at each site. A site on the uptime registry has its report filled from it: check it, add your notes and submit."
      />

      <Tabs<ReportDay>
        aria-label="Which day"
        items={[
          { value: 'today', label: 'Today' },
          { value: 'yesterday', label: 'Yesterday' },
        ]}
        value={day}
        onChange={setDay}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="flex min-w-0 flex-col gap-3 lg:col-span-2">
          <h2 className="text-sm font-semibold text-text-muted">
            Sites {day} · {submittedCount} of {sites.length} submitted
          </h2>
          <ul className="flex flex-col gap-2">
            {loadingDay ? (
              <SkeletonListItems count={5} />
            ) : sites.length === 0 ? (
              <li className="rounded-lg border border-border bg-surface p-4 text-sm text-text-muted">
                No sites are assigned to you yet.
              </li>
            ) : (
              sites.map((site) => {
                const selected = site.siteId === (selectedSite?.siteId ?? null)
                const { label, tone } = statusLabel(statusOf(site)?.status)
                return (
                  <li key={site.siteId}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(site.siteId)}
                      className={`w-full min-w-0 rounded-lg border p-4 text-left transition-colors ${
                        selected
                          ? 'border-primary bg-primary-soft'
                          : 'border-border bg-surface hover:bg-surface-subtle'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-text">{site.customerSiteCode}</p>
                          <p className="truncate text-xs text-text-muted">{site.name}</p>
                        </div>
                        <StatusBadge label={label} tone={tone} className="shrink-0" />
                      </div>
                    </button>
                  </li>
                )
              })
            )}
          </ul>
        </div>

        <div className="min-w-0 lg:col-span-3">
          {loadingDay ? (
            <SkeletonDetailPane />
          ) : !selectedSite ? (
            <div className="flex min-h-48 flex-col items-center justify-center rounded-lg border border-dashed border-border p-8 text-center text-sm text-text-muted">
              No sites are assigned to you yet.
            </div>
          ) : (
            <DailyReportDetailPane
              key={`${selectedSite.siteId}:${reportDate}:${statusOf(selectedSite)?.reportId ?? 'new'}`}
              site={selectedSite}
              reportDate={reportDate}
              status={statusOf(selectedSite)}
            />
          )}
        </div>
      </div>
    </div>
  )
}
