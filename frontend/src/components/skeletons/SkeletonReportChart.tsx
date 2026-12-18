import { Skeleton } from './Skeleton'

export interface SkeletonReportChartProps {
  height?: number
}

// One chart-shaped placeholder -- a title line above a bordered block --
// standing in for either ReportBarChart.tsx or ReportDonutChart.tsx while a
// PDF-preview panel's figures are loading; which one a given slot becomes
// isn't known until the data arrives, so one shape serves both.
export function SkeletonReportChart({ height = 160 }: SkeletonReportChartProps) {
  return (
    <div className="flex flex-col gap-2">
      <Skeleton height={14} className="w-40" />
      <Skeleton height={height} className="w-full" rounded="lg" />
    </div>
  )
}

export interface SkeletonReportChartGridProps {
  count?: number
}

// The two-column "Breakdown"-style grid every preview panel lays its charts
// in (grid-cols-1 lg:grid-cols-2), filled with SkeletonReportChart blocks.
export function SkeletonReportChartGrid({ count = 2 }: SkeletonReportChartGridProps) {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {Array.from({ length: count }).map((_, i) => (
        <SkeletonReportChart key={i} />
      ))}
    </div>
  )
}
