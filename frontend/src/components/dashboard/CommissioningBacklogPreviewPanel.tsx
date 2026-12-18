import { useMemo } from 'react'
import { ClipboardDocumentCheckIcon, ClockIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'

import { ReportBarChart } from './ReportBarChart'
import { ReportCallouts } from './ReportCallouts'
import { ReportPrintHeader } from './ReportPrintHeader'
import { ReportSectionHeader } from './ReportSectionHeader'
import { StatCard } from './StatCard'
import { useAcceptances } from '../../hooks'
import { SkeletonReportCallouts, SkeletonReportChart, SkeletonReportChartGrid, SkeletonStatCards } from '../skeletons'
import type { Acceptance } from '../../types'
import { backlogCallouts, backlogDaysPerStageBars, backlogLongestWaitingBars, backlogStageBars } from '../../utils'

const NO_ACCEPTANCES: Acceptance[] = []

// The Exports tab's commissioning backlog: a backlog-by-stage bar chart, a
// longest-waiting bar and callout chips -- analytics only, no per-site
// detail table (DECISIONS 096).
export function CommissioningBacklogPreviewPanel() {
  const acceptancesQuery = useAcceptances({ openOnly: true })
  const acceptances = useMemo(() => acceptancesQuery.data ?? NO_ACCEPTANCES, [acceptancesQuery.data])
  const callouts = useMemo(() => backlogCallouts(acceptances), [acceptances])
  const stageBars = useMemo(() => backlogStageBars(acceptances), [acceptances])
  const longestWaitingBars = useMemo(() => backlogLongestWaitingBars(acceptances), [acceptances])
  const daysPerStageBars = useMemo(() => backlogDaysPerStageBars(acceptances), [acceptances])
  const overdue = acceptances.filter((a) => a.overdue).length

  return (
    <div className="flex flex-col gap-5">
      <ReportPrintHeader
        title="Commissioning backlog"
        scope="Every site not yet accepted, today"
        basis="Time waiting for inspection is not operational performance."
      />
      {acceptancesQuery.isLoading ? (
        <>
          <SkeletonStatCards count={3} />
          <SkeletonReportCallouts />
          <SkeletonReportChartGrid count={2} />
          <SkeletonReportChart />
        </>
      ) : (
        <>
          <ReportSectionHeader title="Overview" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 print:break-inside-avoid">
            <StatCard
              label="Sites awaiting acceptance"
              value={acceptances.length}
              icon={ClipboardDocumentCheckIcon}
            />
            <StatCard label="Overdue" value={overdue} icon={ExclamationTriangleIcon} />
            <StatCard
              label="Longest waiting"
              value={
                acceptances.length > 0
                  ? `${Math.round(Math.max(...acceptances.map((a) => a.readyAgeHours)))} h`
                  : '—'
              }
              icon={ClockIcon}
            />
          </div>
          <ReportCallouts items={callouts} />

          {(stageBars.length > 0 || longestWaitingBars.length > 0) && (
            <>
              <ReportSectionHeader title="Breakdown" />
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {stageBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="Backlog by stage">
                    <h3 className="text-sm font-semibold text-text">Backlog by stage</h3>
                    <ReportBarChart items={stageBars} ariaLabel="Backlog by stage" color="var(--color-warning-500)" />
                  </section>
                )}
                {longestWaitingBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="Longest waiting sites">
                    <h3 className="text-sm font-semibold text-text">Longest waiting</h3>
                    <ReportBarChart
                      items={longestWaitingBars}
                      formatValue={(value) => `${value} h`}
                      ariaLabel="Sites waiting longest for acceptance, in hours"
                      color="var(--color-warning-500)"
                    />
                  </section>
                )}
              </div>
            </>
          )}

          {daysPerStageBars.length > 0 && (
            <section className="flex flex-col gap-2" aria-label="Mean days in each stage, sites currently there">
              <h3 className="text-sm font-semibold text-text">Mean days in stage, right now</h3>
              <ReportBarChart
                items={daysPerStageBars}
                formatValue={(value) => `${value} days`}
                ariaLabel="Mean days backlog sites currently in each stage have been there"
                color="var(--color-warning-500)"
              />
            </section>
          )}
        </>
      )}
    </div>
  )
}
