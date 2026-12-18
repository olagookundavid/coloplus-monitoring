import { Skeleton } from './Skeleton'

export interface SkeletonReportCalloutsProps {
  count?: number
}

// Matches ReportCallouts.tsx's DOM: a dot plus a label line and a value line
// per chip, in the same wrapping flex row. Used by every PDF-preview panel
// (components/dashboard/*PreviewPanel.tsx) while its figures are loading.
export function SkeletonReportCallouts({ count = 3 }: SkeletonReportCalloutsProps) {
  return (
    <div className="flex flex-wrap gap-3">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="flex min-w-[11rem] flex-1 items-start gap-2.5 rounded-lg border border-border bg-surface px-4 py-3"
        >
          <Skeleton rounded="full" width={6} height={6} className="mt-1.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <Skeleton height={10} className="w-20" />
            <Skeleton height={16} className="mt-2 w-16" />
          </div>
        </div>
      ))}
    </div>
  )
}
