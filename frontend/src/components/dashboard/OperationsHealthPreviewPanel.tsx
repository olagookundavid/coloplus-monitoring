import { useMemo } from 'react'
import { ClockIcon, ExclamationTriangleIcon, ShieldExclamationIcon } from '@heroicons/react/24/outline'

import { ReportBarChart } from './ReportBarChart'
import { ReportCallouts } from './ReportCallouts'
import { ReportDonutChart } from './ReportDonutChart'
import { ReportPrintHeader } from './ReportPrintHeader'
import { ReportSectionHeader } from './ReportSectionHeader'
import { StatCard } from './StatCard'
import { useOperationsHealthPreview } from '../../hooks'
import { SkeletonReportCallouts, SkeletonReportChart, SkeletonReportChartGrid, SkeletonStatCards } from '../skeletons'
import {
  opsHealthApprovalsCallouts,
  opsHealthFuelCallouts,
  opsHealthFuelDeliveryBars,
  opsHealthLateEntryBars,
  opsHealthPowerModeSlices,
  opsHealthRegistryCallouts,
  opsHealthSilentGapBars,
  opsHealthVoidsByUserBars,
} from '../../utils'
import { AlertBanner } from '../ui'

export interface OperationsHealthPreviewPanelProps {
  from: string
  to: string
  region: string
}

// The Exports tab's sixth, staff-only pack (DECISIONS 097): late and
// backdated registry entries, voids, silent gaps and power mode mix; the
// approvals queue; and fuel delivery frequency -- the pasted heuristics that
// fit none of the other five report cards. No CSV export backs this one, and
// it never appears on the customer's Reports tab (the backend also refuses
// the customer role outright).
export function OperationsHealthPreviewPanel({ from, to, region }: OperationsHealthPreviewPanelProps) {
  const previewQuery = useOperationsHealthPreview({ from, to, region: region || undefined }, Boolean(from && to))
  const preview = previewQuery.data

  const registryCallouts = useMemo(() => (preview ? opsHealthRegistryCallouts(preview) : []), [preview])
  const approvalsCallouts = useMemo(() => (preview ? opsHealthApprovalsCallouts(preview) : []), [preview])
  const fuelCalloutItems = useMemo(() => (preview ? opsHealthFuelCallouts(preview) : []), [preview])
  const lateEntryBars = useMemo(() => (preview ? opsHealthLateEntryBars(preview) : []), [preview])
  const silentGapBars = useMemo(() => (preview ? opsHealthSilentGapBars(preview) : []), [preview])
  const voidsByUserBars = useMemo(() => (preview ? opsHealthVoidsByUserBars(preview) : []), [preview])
  const powerModeSlices = useMemo(() => (preview ? opsHealthPowerModeSlices(preview) : []), [preview])
  const fuelDeliveryBars = useMemo(() => (preview ? opsHealthFuelDeliveryBars(preview) : []), [preview])

  const lateTotal = preview?.sites.reduce((sum, s) => sum + s.lateEntries, 0) ?? 0
  const voidsTotal = preview?.sites.reduce((sum, s) => sum + s.voids, 0) ?? 0

  if (!from || !to) {
    return (
      <div className="flex flex-col gap-5">
        <ReportPrintHeader
          title="Operations health"
          scope="No period chosen"
          basis="Pick a period on the Exports tab, then preview again."
        />
        <AlertBanner tone="info" title="Pick a period first, then open this preview again." />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <ReportPrintHeader
        title="Operations health"
        scope={`${region || 'All regions'}, ${from} to ${to}`}
        basis="Staff only: late and backdated entries, voids, silent gaps, power mode mix, the approvals queue and fuel delivery frequency. No CSV export backs this preview."
      />
      {previewQuery.isLoading ? (
        <>
          <SkeletonStatCards count={3} />
          <SkeletonReportCallouts />
          <SkeletonReportChartGrid count={2} />
          <SkeletonReportChartGrid count={2} />
          <SkeletonReportChart />
        </>
      ) : (
        <>
          <ReportSectionHeader title="Overview" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 print:break-inside-avoid">
            <StatCard label="Late or backdated entries" value={lateTotal} icon={ClockIcon} />
            <StatCard label="Voided entries" value={voidsTotal} icon={ExclamationTriangleIcon} />
            <StatCard label="Open approvals" value={preview?.approvals.openCount ?? '—'} icon={ShieldExclamationIcon} />
          </div>
          <ReportCallouts items={[...registryCallouts, ...approvalsCallouts, ...fuelCalloutItems]} />

          {(lateEntryBars.length > 0 || silentGapBars.length > 0) && (
            <>
              <ReportSectionHeader title="Registry discipline" />
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {lateEntryBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="Sites with the most late entries">
                    <h3 className="text-sm font-semibold text-text">Sites with the most late entries</h3>
                    <ReportBarChart items={lateEntryBars} ariaLabel="Sites ranked by late or backdated registry entries" />
                  </section>
                )}
                {silentGapBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="Sites with the widest silent gap">
                    <h3 className="text-sm font-semibold text-text">Widest silent gap, by site</h3>
                    <ReportBarChart
                      items={silentGapBars}
                      formatValue={(value) => `${value} h`}
                      ariaLabel="Sites ranked by the longest stretch with no status entry"
                      color="var(--color-warning-500)"
                    />
                  </section>
                )}
              </div>
            </>
          )}

          {(voidsByUserBars.length > 0 || powerModeSlices.length > 0) && (
            <>
              <ReportSectionHeader title="Voids and power mode" />
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {voidsByUserBars.length > 0 && (
                  <section className="flex flex-col gap-2" aria-label="Entries voided, by user">
                    <h3 className="text-sm font-semibold text-text">Voided entries, by user</h3>
                    <ReportBarChart items={voidsByUserBars} ariaLabel="Voided registry entries ranked by the user who voided them" />
                  </section>
                )}
                {powerModeSlices.length > 0 && (
                  <ReportDonutChart
                    title="Power mode mix"
                    slices={powerModeSlices}
                    formatValue={(value) => `${Math.round(value / 60)} h`}
                  />
                )}
              </div>
            </>
          )}

          {fuelDeliveryBars.length > 0 && (
            <section className="flex flex-col gap-2" aria-label="Mean days between fuel deliveries, by site">
              <h3 className="text-sm font-semibold text-text">Mean days between deliveries, by site</h3>
              <ReportBarChart
                items={fuelDeliveryBars}
                formatValue={(value) => `${value} days`}
                ariaLabel="Mean days between fuel deliveries, the most frequently resupplied sites first"
              />
            </section>
          )}
        </>
      )}
    </div>
  )
}
