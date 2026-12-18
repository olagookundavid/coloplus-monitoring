import { useMemo } from 'react'
import { ClockIcon, ExclamationTriangleIcon, FireIcon } from '@heroicons/react/24/outline'

import { ReportBarChart } from './ReportBarChart'
import { ReportCallouts } from './ReportCallouts'
import { ReportDonutChart } from './ReportDonutChart'
import { ReportPrintHeader } from './ReportPrintHeader'
import { ReportSectionHeader } from './ReportSectionHeader'
import { StatCard } from './StatCard'
import { useReporterIncidents } from '../../hooks'
import { SkeletonReportCallouts, SkeletonReportChartGrid, SkeletonStatCards } from '../skeletons'
import {
  formatMinutesTotal,
  incidentAgeingBars,
  incidentCategoryBars,
  incidentLifecycleStageBars,
  incidentRegisterCallouts,
  incidentRestoreTimeByCategoryBars,
  incidentRestoreTimeByOperatorBars,
  incidentRestoreTimeCallouts,
  incidentRootCauseBars,
  incidentSeverityDonutSlices,
  incidentsInRange,
  previousRange,
  reportTrend,
} from '../../utils'

export interface IncidentRegisterPreviewPanelProps {
  from: string
  to: string
}

// The Exports tab's incident register: a category bar chart, a severity
// donut and callout chips -- analytics only, no per-incident detail table
// (DECISIONS 096). Reads the same incidents list the reporter/supervisor
// screens already use (it has no period filter of its own) and narrows it
// to the chosen period here.
export function IncidentRegisterPreviewPanel({ from, to }: IncidentRegisterPreviewPanelProps) {
  const incidentsQuery = useReporterIncidents()
  const incidents = useMemo(
    () => incidentsInRange(incidentsQuery.data ?? [], from, to),
    [incidentsQuery.data, from, to]
  )
  const callouts = useMemo(() => incidentRegisterCallouts(incidents), [incidents])
  const categoryBars = useMemo(() => incidentCategoryBars(incidents), [incidents])
  const severitySlices = useMemo(() => incidentSeverityDonutSlices(incidents), [incidents])
  const restoreTimeCallouts = useMemo(() => incidentRestoreTimeCallouts(incidents), [incidents])
  const restoreByCategoryBars = useMemo(() => incidentRestoreTimeByCategoryBars(incidents), [incidents])
  const restoreByOperatorBars = useMemo(() => incidentRestoreTimeByOperatorBars(incidents), [incidents])
  const rootCauseBars = useMemo(() => incidentRootCauseBars(incidents), [incidents])
  const ageingBars = useMemo(() => incidentAgeingBars(incidents), [incidents])
  const lifecycleBars = useMemo(() => incidentLifecycleStageBars(incidents), [incidents])
  const open = incidents.filter((i) => !i.restoredAt).length
  const critical = incidents.filter((i) => i.severity === 'critical').length

  // The same window immediately before this one, from the same already-
  // fetched list -- no new request, just filtered a second time.
  const prev = previousRange({ from, to })
  const prevIncidents = useMemo(
    () => incidentsInRange(incidentsQuery.data ?? [], prev.from, prev.to),
    [incidentsQuery.data, prev.from, prev.to]
  )
  const startedTrend = reportTrend(incidents.length, prevIncidents.length, {
    higherIsBetter: false,
    label: 'vs the period before',
  })

  return (
    <div className="flex flex-col gap-5">
      <ReportPrintHeader
        title="Incident register"
        scope={`${from} to ${to}`}
        basis="Published incidents are what a customer sees; this list shows every incident in scope."
      />
      {incidentsQuery.isLoading ? (
        <>
          <SkeletonStatCards count={3} />
          <SkeletonReportCallouts />
          <SkeletonReportChartGrid count={2} />
          <SkeletonReportCallouts count={2} />
          <SkeletonReportChartGrid count={2} />
          <SkeletonReportChartGrid count={3} />
        </>
      ) : (
        <>
          <ReportSectionHeader title="Overview" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 print:break-inside-avoid">
            <StatCard
              label="Incidents started"
              value={incidents.length}
              icon={ExclamationTriangleIcon}
              trend={startedTrend}
            />
            <StatCard label="Still open" value={open} icon={ClockIcon} />
            <StatCard label="Critical" value={critical} icon={FireIcon} />
          </div>
          <ReportCallouts items={callouts} />

          {(categoryBars.length > 0 || severitySlices.length > 0) && (
            <>
              <ReportSectionHeader title="Breakdown" />
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {categoryBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="Incidents by category">
                    <h3 className="text-sm font-semibold text-text">Incidents by category</h3>
                    <ReportBarChart items={categoryBars} ariaLabel="Incidents by category" />
                  </section>
                )}
                {severitySlices.length > 0 && (
                  <ReportDonutChart title="Incidents by severity" slices={severitySlices} />
                )}
              </div>
            </>
          )}

          {restoreTimeCallouts.length > 0 && (
            <>
              <ReportSectionHeader title="Restore time" />
              <ReportCallouts items={restoreTimeCallouts} />
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {restoreByCategoryBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="Mean restore time by fault category">
                    <h3 className="text-sm font-semibold text-text">Mean restore time by fault category</h3>
                    <ReportBarChart
                      items={restoreByCategoryBars}
                      formatValue={(value) => formatMinutesTotal(value)}
                      ariaLabel="Mean restore time by fault category"
                    />
                  </section>
                )}
                {restoreByOperatorBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="Mean restore time by who recorded the restoration">
                    <h3 className="text-sm font-semibold text-text">Mean restore time by who recorded it</h3>
                    <ReportBarChart
                      items={restoreByOperatorBars}
                      formatValue={(value) => formatMinutesTotal(value)}
                      ariaLabel="Mean restore time by who recorded the restoration"
                    />
                  </section>
                )}
              </div>
            </>
          )}

          {(rootCauseBars.length > 0 || ageingBars.length > 0 || lifecycleBars.length > 0) && (
            <>
              <ReportSectionHeader title="Root cause, ageing and lifecycle" />
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {rootCauseBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="Recorded root causes, closed incidents">
                    <h3 className="text-sm font-semibold text-text">Recorded root causes</h3>
                    <ReportBarChart items={rootCauseBars} ariaLabel="Recorded root causes of closed incidents" />
                  </section>
                )}
                {ageingBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="How long still-open incidents have been open">
                    <h3 className="text-sm font-semibold text-text">Open incidents by age</h3>
                    <ReportBarChart items={ageingBars} ariaLabel="Still-open incidents bucketed by how long they have been open" />
                  </section>
                )}
                {lifecycleBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="Mean time spent in each lifecycle stage">
                    <h3 className="text-sm font-semibold text-text">Mean time per lifecycle stage</h3>
                    <ReportBarChart
                      items={lifecycleBars}
                      formatValue={(value) => formatMinutesTotal(value)}
                      ariaLabel="Mean time spent in each incident lifecycle stage"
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
