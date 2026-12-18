import { useMemo } from 'react'
import { BoltIcon, ChartBarIcon, SignalIcon } from '@heroicons/react/24/outline'

import { ReportBarChart } from './ReportBarChart'
import { ReportCallouts } from './ReportCallouts'
import { ReportDonutChart } from './ReportDonutChart'
import { ReportPrintHeader } from './ReportPrintHeader'
import { ReportSectionHeader } from './ReportSectionHeader'
import { StatCard } from './StatCard'
import { useMonthlyPerformancePreview } from '../../hooks'
import { SkeletonReportCallouts, SkeletonReportChartGrid, SkeletonStatCards } from '../skeletons'
import {
  formatPercent,
  performanceBelowTargetBars,
  performanceCallouts,
  performanceGeneratorRelianceCallout,
  performancePowerModeSlices,
  performanceSlaDonutSlices,
  previousMonth,
  reportTrend,
} from '../../utils'
import { AlertBanner } from '../ui'

export interface MonthlyPerformancePreviewPanelProps {
  month: string
  region: string
}

// The Exports tab's monthly performance pack: an SLA pass/fail donut, a bar
// of the sites furthest below target, and callout chips -- analytics only,
// no per-site detail table (DECISIONS 096).
export function MonthlyPerformancePreviewPanel({ month, region }: MonthlyPerformancePreviewPanelProps) {
  const previewQuery = useMonthlyPerformancePreview({ month, region: region || undefined }, Boolean(month))
  const preview = previewQuery.data

  // The previous calendar month, for a real "vs last month" change.
  const prevMonth = month ? previousMonth(month) : ''
  const prevPreviewQuery = useMonthlyPerformancePreview(
    { month: prevMonth, region: region || undefined },
    Boolean(prevMonth)
  )
  const prevPreview = prevPreviewQuery.data
  const availabilityTrend = reportTrend(
    preview?.averageAvailabilityPercent ?? null,
    prevPreview?.averageAvailabilityPercent ?? null,
    { higherIsBetter: true, label: 'vs last month' }
  )
  const incidentsTrend = reportTrend(preview?.incidentsStarted ?? null, prevPreview?.incidentsStarted ?? null, {
    higherIsBetter: false,
    label: 'vs last month',
  })

  const callouts = useMemo(() => (preview ? performanceCallouts(preview) : []), [preview])
  const slaSlices = useMemo(() => (preview ? performanceSlaDonutSlices(preview) : []), [preview])
  const belowTargetBars = useMemo(() => (preview ? performanceBelowTargetBars(preview) : []), [preview])
  const powerModeSlices = useMemo(() => (preview ? performancePowerModeSlices(preview) : []), [preview])
  const generatorReliance = useMemo(
    () => (preview ? performanceGeneratorRelianceCallout(preview) : null),
    [preview]
  )

  if (!month) {
    return (
      <div className="flex flex-col gap-5">
        <ReportPrintHeader
          title="Monthly performance"
          scope="No month chosen"
          basis="Pick a month on the Monthly performance card, then preview again."
        />
        <AlertBanner tone="info" title="Pick a month first, then open this preview again." />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <ReportPrintHeader
        title="Monthly performance"
        scope={`${region || 'All regions'}, ${month}`}
        basis="A full calendar month's figures per site, capped to today if the month hasn't finished."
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
            <StatCard label="Sites assessed" value={preview?.sitesAssessed ?? '—'} icon={ChartBarIcon} />
            <StatCard
              label="Average availability"
              value={formatPercent(preview?.averageAvailabilityPercent ?? null)}
              icon={SignalIcon}
              trend={availabilityTrend}
            />
            <StatCard
              label="Incidents started"
              value={preview?.incidentsStarted ?? '—'}
              icon={BoltIcon}
              trend={incidentsTrend}
            />
          </div>
          <ReportCallouts items={generatorReliance ? [...callouts, generatorReliance] : callouts} />

          <ReportSectionHeader title="Breakdown" />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <ReportDonutChart title="Meeting the SLA target" slices={slaSlices} />
            {powerModeSlices.length > 0 && (
              <ReportDonutChart
                title="Power mode mix"
                slices={powerModeSlices}
                formatValue={(value) => `${Math.round(value / 60)} h`}
              />
            )}
            {belowTargetBars.length > 0 && (
              <section className="flex flex-col gap-2" aria-label="Sites furthest below target">
                <h3 className="text-sm font-semibold text-text">Sites furthest below target</h3>
                <ReportBarChart
                  items={belowTargetBars}
                  formatValue={(value) => `${value.toFixed(1)}%`}
                  ariaLabel="Sites furthest below the SLA target, by availability percent"
                />
              </section>
            )}
          </div>
        </>
      )}
    </div>
  )
}
