import { useEffect, useState } from 'react'
import { ArrowLeftIcon, PrinterIcon } from '@heroicons/react/24/outline'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'

import {
  CommissioningBacklogPreviewPanel,
  DailySummariesPreviewPanel,
  IncidentRegisterPreviewPanel,
  MonthlyPerformancePreviewPanel,
  OperationsHealthPreviewPanel,
  WeeklyExceptionsPreviewPanel,
} from '../../components/dashboard'
import { Logo } from '../../components/icons'
import { AlertBanner, Button } from '../../components/ui'
import type { ExportPreviewKind } from '../../types'
import { formatDateTimeWAT } from '../../utils'

const REPORT_TITLES: Record<ExportPreviewKind, string> = {
  daily_summaries: 'Daily summaries',
  incident_register: 'Incident register',
  monthly_performance: 'Monthly performance',
  weekly_exceptions: 'Weekly exceptions',
  commissioning_backlog: 'Commissioning backlog',
  operations_health: 'Operations health',
}

function isExportPreviewKind(value: string | undefined): value is ExportPreviewKind {
  return Boolean(value) && value! in REPORT_TITLES
}

// The PDF view for one of the Exports tab's five report cards (DECISIONS
// 096): its own route, outside every portal layout, so it carries no
// sidebar, topbar, bottom nav or hub tab bar to leak into a print -- just
// this small toolbar and the report's own analytics. Reached from both the
// staff Exports tab (IssuedExports.tsx) and the customer Reports tab
// (pages/customer/Reports.tsx), which build the URL with exportPrintPath().
export function ExportPrintView() {
  const { kind } = useParams<{ kind: string }>()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const get = (key: string) => searchParams.get(key) ?? ''
  // The moment this report was opened to be printed or saved -- captured
  // once, not on every render, so it reads the same on screen and on the
  // printed page.
  const [generatedAt] = useState(() => new Date().toISOString())

  useEffect(() => {
    const previousTitle = document.title
    if (isExportPreviewKind(kind)) document.title = `${REPORT_TITLES[kind]} report`
    return () => {
      document.title = previousTitle
    }
  }, [kind])

  const toolbar = (
    <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
      <Button variant="outline" size="sm" icon={ArrowLeftIcon} onClick={() => navigate(-1)}>
        Back
      </Button>
      <Button variant="outline" size="sm" icon={PrinterIcon} onClick={() => window.print()}>
        Print or save as PDF
      </Button>
    </div>
  )

  // The letterhead every PDF template opens with: the Coloplus mark on its
  // own teal band, never hidden in print -- it's the one piece of chrome
  // this page is supposed to carry (frontend/CLAUDE.md §13, DECISIONS 096).
  const letterhead = (
    <header className="flex flex-wrap items-center justify-between gap-4 rounded-lg border-b-4 border-primary-700 bg-linear-to-r from-primary-700 to-primary-500 px-5 py-4 text-white print:rounded-none">
      <div className="flex min-w-0 items-center gap-4">
        <Logo variant="full" tone="dark" className="h-8 shrink-0" />
        <div className="h-8 w-px shrink-0 bg-white/30" aria-hidden="true" />
        <div className="min-w-0">
          <p className="truncate text-base font-semibold leading-tight">Coloplus Remote Monitoring System</p>
          <p className="truncate text-xs text-primary-50">Power services performance report</p>
        </div>
      </div>
      <p className="shrink-0 text-xs text-primary-50">Generated {formatDateTimeWAT(generatedAt)} WAT</p>
    </header>
  )

  if (!isExportPreviewKind(kind)) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-5 p-4 sm:p-8">
        {toolbar}
        {letterhead}
        <AlertBanner tone="warning" title="This report isn't one of the five the Exports tab offers." />
      </div>
    )
  }

  const body = (() => {
    switch (kind) {
      case 'daily_summaries':
        return <DailySummariesPreviewPanel region={get('region')} period={get('period') || 'Today'} />
      case 'incident_register':
        return <IncidentRegisterPreviewPanel from={get('from')} to={get('to')} />
      case 'monthly_performance':
        return <MonthlyPerformancePreviewPanel month={get('month')} region={get('region')} />
      case 'weekly_exceptions':
        return <WeeklyExceptionsPreviewPanel weekStart={get('weekStart')} region={get('region')} />
      case 'commissioning_backlog':
        return <CommissioningBacklogPreviewPanel />
      case 'operations_health':
        return <OperationsHealthPreviewPanel from={get('from')} to={get('to')} region={get('region')} />
    }
  })()

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5 p-4 sm:p-8 print:max-w-none print:p-0">
      {toolbar}
      {letterhead}
      {body}
    </div>
  )
}
