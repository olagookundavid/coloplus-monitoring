import { ArrowPathIcon } from '@heroicons/react/24/outline'

import type { DailyReport } from '../../types'
import { AlertBanner, Button } from '../ui'
import { ReportIntervalTimeline } from './ReportIntervalTimeline'

export interface RegistryReportPeriodsProps {
  report: DailyReport
  /** The reporting day, yyyy-mm-dd. */
  reportDate: string
}

// The periods of a report the uptime registry drafted: read-only, with the
// generator runtime the registry worked out. To change them, change the
// registry entries (the draft is refreshed from them when it is saved or submitted).
export function RegistryReportPeriods({ report, reportDate }: RegistryReportPeriodsProps) {
  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-lg bg-surface-subtle p-3 text-sm text-text-muted">
        These periods come from the uptime registry. Change the registry entries to change them.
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
  onFill: () => void
  filling: boolean
}

// Shown instead of the typed form for a day that comes from the registry: the
// way forward is to fill the report from it.
export function RegistryDayNotice({ message, onFill, filling }: RegistryDayNoticeProps) {
  return (
    <div className="flex flex-col gap-3">
      <AlertBanner
        tone="info"
        title="This day comes from the uptime registry"
        description={
          message ??
          "This site's reports are filled from the registry, not typed. Fill it now, then check it and submit."
        }
      />
      <div>
        <Button icon={ArrowPathIcon} onClick={onFill} loading={filling}>
          Fill from registry
        </Button>
      </div>
    </div>
  )
}
