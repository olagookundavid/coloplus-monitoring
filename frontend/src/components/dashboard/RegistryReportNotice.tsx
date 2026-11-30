import { ROUTES } from '../../constants'
import type { DailyReport } from '../../types'
import { AlertBanner } from '../ui'
import { ReportIntervalTimeline } from './ReportIntervalTimeline'

export interface RegistryReportPeriodsProps {
  report: DailyReport
  /** The reporting day, yyyy-mm-dd. */
  reportDate: string
}

// The periods of a report the uptime registry closed by itself: read-only, with
// the generator runtime the registry worked out. Nobody checks or submits it.
// To change it, change the registry entries; the day is revised from them.
export function RegistryReportPeriods({ report, reportDate }: RegistryReportPeriodsProps) {
  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-lg bg-surface-subtle p-3 text-sm text-text-muted">
        This day was closed automatically from the uptime registry. There is nothing to type, check
        or submit.
      </p>
      <ReportIntervalTimeline reportDate={reportDate} intervals={report.intervals ?? []} />
      <p className="text-sm text-text-muted">
        Generator runtime from the registry:{' '}
        <strong className="text-text">
          {report.generatorHours === null || report.generatorHours === undefined
            ? '—'
            : `${report.generatorHours} h`}
        </strong>
      </p>
    </div>
  )
}

export interface RegistryDayNoticeProps {
  /** The API's own words when it refused hand entry; absent when the page
      already knows the day comes from the registry. */
  message?: string | null
}

// Shown instead of the typed form for a day that comes from the registry: that
// day closes by itself at midnight, so there is nothing to fill in.
export function RegistryDayNotice({ message }: RegistryDayNoticeProps) {
  return (
    <AlertBanner
      tone="info"
      title="This day comes from the uptime registry"
      description={
        message ??
        "This site's days are closed automatically at midnight from the registry. There is nothing to type or submit. To change a day, change the registry entries."
      }
      action={{ label: 'Open the Uptime Registry', to: ROUTES.UPTIME_REGISTRY }}
    />
  )
}
