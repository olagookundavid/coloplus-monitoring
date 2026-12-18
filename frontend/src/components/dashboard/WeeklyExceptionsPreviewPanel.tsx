import { useMemo } from 'react'
import { ClockIcon, DocumentMagnifyingGlassIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'

import { ReportBarChart } from './ReportBarChart'
import { ReportCallouts } from './ReportCallouts'
import { ReportPrintHeader } from './ReportPrintHeader'
import { ReportSectionHeader } from './ReportSectionHeader'
import { StatCard } from './StatCard'
import { useWeeklyExceptionsPreview } from '../../hooks'
import { SkeletonReportCallouts, SkeletonReportChartGrid, SkeletonStatCards } from '../skeletons'
import type { WeeklyExceptionsPreviewSite } from '../../types'
import {
  exceptionCallouts,
  exceptionOutageMinutesBars,
  exceptionReasonBars,
  exceptionRepeatOffenderBars,
  formatMinutesTotal,
  previousWeekStart,
  reportTrend,
} from '../../utils'
import { AlertBanner } from '../ui'

export interface WeeklyExceptionsPreviewPanelProps {
  weekStart: string
  region: string
}

const NO_SITES: WeeklyExceptionsPreviewSite[] = []

// The Exports tab's weekly exception report: a reason bar chart, an
// outage-minutes bar and callout chips -- analytics only, no per-site
// detail table (DECISIONS 096).
export function WeeklyExceptionsPreviewPanel({ weekStart, region }: WeeklyExceptionsPreviewPanelProps) {
  const previewQuery = useWeeklyExceptionsPreview({ weekStart, region: region || undefined }, Boolean(weekStart))
  const preview = previewQuery.data
  const sites = preview?.sites ?? NO_SITES

  const callouts = useMemo(() => (preview ? exceptionCallouts(preview) : []), [preview])
  const reasonBars = useMemo(() => (preview ? exceptionReasonBars(preview) : []), [preview])
  const outageMinutesBars = useMemo(() => (preview ? exceptionOutageMinutesBars(preview) : []), [preview])
  const repeatOffenderBars = useMemo(() => (preview ? exceptionRepeatOffenderBars(preview) : []), [preview])
  const totalOutageMinutes = sites.reduce((sum, site) => sum + site.outageMinutes, 0)
  const totalOverdue = sites.reduce((sum, site) => sum + site.overdueIncidents, 0)

  // The week immediately before this one, for a real "vs last week" change.
  const prevWeekStart = weekStart ? previousWeekStart(weekStart) : ''
  const prevPreviewQuery = useWeeklyExceptionsPreview(
    { weekStart: prevWeekStart, region: region || undefined },
    Boolean(prevWeekStart)
  )
  const prevSites = prevPreviewQuery.data?.sites ?? NO_SITES
  const prevTotalOutageMinutes = prevSites.reduce((sum, site) => sum + site.outageMinutes, 0)
  const outageMinutesTrend = reportTrend(totalOutageMinutes, prevTotalOutageMinutes, {
    higherIsBetter: false,
    label: 'vs last week',
  })
  const sitesTrend = reportTrend(sites.length, prevSites.length, {
    higherIsBetter: false,
    label: 'vs last week',
  })

  if (!weekStart) {
    return (
      <div className="flex flex-col gap-5">
        <ReportPrintHeader
          title="Weekly exceptions"
          scope="No week chosen"
          basis="Pick a day on the Weekly exceptions card, then preview again."
        />
        <AlertBanner tone="info" title="Pick a day first, then open this preview again." />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <ReportPrintHeader
        title="Weekly exceptions"
        scope={`${region || 'All regions'}, week of ${weekStart}`}
        basis="Only sites with something to look at -- an outage, a day without a report, a late report, a correction, or an open incident or dispute."
      />
      {previewQuery.isLoading ? (
        <>
          <SkeletonStatCards count={3} />
          <SkeletonReportCallouts />
          <SkeletonReportChartGrid count={3} />
        </>
      ) : (
        <>
          <ReportSectionHeader title="Overview" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 print:break-inside-avoid">
            <StatCard
              label="Sites with something to look at"
              value={preview ? `${sites.length} of ${preview.sitesInView}` : '—'}
              icon={DocumentMagnifyingGlassIcon}
              trend={sitesTrend}
            />
            <StatCard
              label="Outage minutes"
              value={formatMinutesTotal(totalOutageMinutes)}
              icon={ClockIcon}
              trend={outageMinutesTrend}
            />
            <StatCard label="Overdue incidents" value={totalOverdue} icon={ExclamationTriangleIcon} />
          </div>
          <ReportCallouts items={callouts} />

          {(reasonBars.length > 0 || outageMinutesBars.length > 0 || repeatOffenderBars.length > 0) && (
            <>
              <ReportSectionHeader title="Breakdown" />
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {reasonBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="Exceptions by reason">
                    <h3 className="text-sm font-semibold text-text">Exceptions by reason</h3>
                    <ReportBarChart items={reasonBars} ariaLabel="Exception sites by reason" />
                  </section>
                )}
                {outageMinutesBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="Sites with the most outage minutes">
                    <h3 className="text-sm font-semibold text-text">Sites with the most outage minutes</h3>
                    <ReportBarChart
                      items={outageMinutesBars}
                      formatValue={(value) => formatMinutesTotal(value)}
                      ariaLabel="Sites with the most outage minutes this week"
                    />
                  </section>
                )}
                {repeatOffenderBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="Sites with repeat short outages">
                    <h3 className="text-sm font-semibold text-text">Flapping sites: repeat short outages</h3>
                    <ReportBarChart
                      items={repeatOffenderBars}
                      formatValue={(value) => `${value} outages`}
                      ariaLabel="Sites with the most short outages this week"
                    />
                  </section>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}
