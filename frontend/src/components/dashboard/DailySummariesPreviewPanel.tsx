import { useMemo } from 'react'
import { ClipboardDocumentCheckIcon, ServerStackIcon, SignalIcon } from '@heroicons/react/24/outline'

import { periodToTrendRange } from './DashboardFilterBar'
import { PerformanceTrendChart } from './PerformanceTrendChart'
import { ReportBarChart } from './ReportBarChart'
import { ReportCallouts } from './ReportCallouts'
import { ReportDonutChart } from './ReportDonutChart'
import { ReportPrintHeader } from './ReportPrintHeader'
import { ReportSectionHeader } from './ReportSectionHeader'
import { StatCard } from './StatCard'
import { usePortfolioOverview, usePortfolioTrend } from '../../hooks'
import { SkeletonReportCallouts, SkeletonReportChart, SkeletonReportChartGrid, SkeletonStatCards } from '../skeletons'
import type { PortfolioSite } from '../../types'
import {
  dailySummariesAvailabilityBars,
  dailySummariesCallouts,
  dataQualityDonutSlices,
  downtimeByRegionBars,
  downtimeByStateBars,
  formatMinutesTotal,
  formatPercent,
  fuelCallouts,
  fuelDaysRemainingBars,
  previousRange,
  rawVsAdjustedAvailabilityBars,
  reportTrend,
} from '../../utils'

export interface DailySummariesPreviewPanelProps {
  region: string
  period: string
}

const NO_SITES: PortfolioSite[] = []

// The Exports tab's daily-summaries report: a trend line, a data-quality
// donut, a lowest-availability bar and a few callout chips -- analytics
// only, no per-site detail table (DECISIONS 096, which replaced that table
// here and on the other four report kinds).
export function DailySummariesPreviewPanel({ region, period }: DailySummariesPreviewPanelProps) {
  const { from, to } = periodToTrendRange(period)
  const overviewQuery = usePortfolioOverview({ region: region || undefined, from, to })
  const trendQuery = usePortfolioTrend({ region: region || undefined, from, to })
  const overview = overviewQuery.data
  const sites = overview?.sites ?? NO_SITES

  // The period immediately before this one, for a real "vs the period
  // before" change on the stat cards instead of a sentence.
  const prev = previousRange({ from, to })
  const prevOverviewQuery = usePortfolioOverview({ region: region || undefined, ...prev })
  const prevOverview = prevOverviewQuery.data
  const availabilityTrend = reportTrend(
    overview?.portfolio.reportedAvailabilityPct ?? null,
    prevOverview?.portfolio.reportedAvailabilityPct ?? null,
    { higherIsBetter: true, label: 'vs the period before' }
  )
  const outagesTrend = reportTrend(overview?.outagesThisWeek ?? null, prevOverview?.outagesThisWeek ?? null, {
    higherIsBetter: false,
    label: 'vs the period before',
  })

  const callouts = useMemo(
    () => (overview ? [...dailySummariesCallouts(overview), ...fuelCallouts(sites)] : []),
    [overview, sites]
  )
  const qualitySlices = useMemo(() => dataQualityDonutSlices(sites), [sites])
  const availabilityBars = useMemo(() => dailySummariesAvailabilityBars(sites), [sites])
  const rawVsAdjustedBars = useMemo(() => rawVsAdjustedAvailabilityBars(sites), [sites])
  const regionBars = useMemo(() => downtimeByRegionBars(sites), [sites])
  const stateBars = useMemo(() => downtimeByStateBars(sites), [sites])
  const fuelBars = useMemo(() => fuelDaysRemainingBars(sites), [sites])

  return (
    <div className="flex flex-col gap-5">
      <ReportPrintHeader
        title="Daily summaries"
        scope={`${region || 'All regions'}, ${from} to ${to}`}
        basis="Approved reports only; a day with none is a gap, not zero."
      />
      {overviewQuery.isLoading ? (
        <>
          <SkeletonStatCards count={3} />
          <SkeletonReportCallouts />
          <SkeletonReportChartGrid count={2} />
          <SkeletonReportChart />
          <SkeletonReportChartGrid count={4} />
        </>
      ) : (
        <>
          <ReportSectionHeader title="Overview" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 print:break-inside-avoid">
            <StatCard
              label="Sites reported"
              value={overview ? `${overview.sitesReported} of ${overview.activeSites}` : '—'}
              icon={ServerStackIcon}
            />
            <StatCard
              label="Reported availability"
              value={formatPercent(overview?.portfolio.reportedAvailabilityPct ?? null)}
              icon={SignalIcon}
              trend={availabilityTrend}
            />
            <StatCard
              label="Outages this week"
              value={overview?.outagesThisWeek ?? '—'}
              icon={ClipboardDocumentCheckIcon}
              trend={outagesTrend}
            />
          </div>
          <ReportCallouts items={callouts} />

          <ReportSectionHeader title="Breakdown" />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {trendQuery.data && trendQuery.data.points.length > 0 && (
              <section className="flex flex-col gap-2" aria-label="Availability trend">
                <h3 className="text-sm font-semibold text-text">Availability over time</h3>
                <PerformanceTrendChart points={trendQuery.data.points} />
              </section>
            )}
            <ReportDonutChart title="Data quality" slices={qualitySlices} />
          </div>
          {availabilityBars.length > 0 && (
            <section className="flex flex-col gap-2" aria-label="Sites with the lowest availability">
              <h3 className="text-sm font-semibold text-text">Sites with the lowest availability</h3>
              <ReportBarChart
                items={availabilityBars}
                formatValue={(value) => formatPercent(value)}
                ariaLabel="Sites with the lowest reported availability"
              />
            </section>
          )}

          {(regionBars.length > 0 ||
            stateBars.length > 0 ||
            rawVsAdjustedBars.length > 0 ||
            fuelBars.length > 0) && (
            <>
              <ReportSectionHeader title="Downtime and fuel" />
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {regionBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="Downtime by region">
                    <h3 className="text-sm font-semibold text-text">Downtime by region</h3>
                    <ReportBarChart
                      items={regionBars}
                      formatValue={(value) => formatMinutesTotal(value)}
                      ariaLabel="Outage minutes pooled by region"
                    />
                  </section>
                )}
                {stateBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="Downtime by state">
                    <h3 className="text-sm font-semibold text-text">Downtime by state</h3>
                    <ReportBarChart
                      items={stateBars}
                      formatValue={(value) => formatMinutesTotal(value)}
                      ariaLabel="Outage minutes pooled by state, the sites with the most first"
                    />
                  </section>
                )}
                {rawVsAdjustedBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="Sites where planned maintenance changed the figure most">
                    <h3 className="text-sm font-semibold text-text">Maintenance adjustment, by site</h3>
                    <ReportBarChart
                      items={rawVsAdjustedBars}
                      formatValue={(value) => `${value.toFixed(1)} pts`}
                      ariaLabel="Percentage-point gap between counting maintenance as served time and excluding it, by site"
                    />
                  </section>
                )}
                {fuelBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="Sites soonest to run out of fuel">
                    <h3 className="text-sm font-semibold text-text">Fuel days remaining, soonest first</h3>
                    <ReportBarChart
                      items={fuelBars}
                      formatValue={(value) => `${value} days`}
                      ariaLabel="Estimated fuel days remaining, the most urgent sites first"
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
