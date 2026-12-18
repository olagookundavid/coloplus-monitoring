import type { ComponentType, ReactNode, SVGProps } from 'react'
import { ArrowDownTrayIcon, ChartBarSquareIcon } from '@heroicons/react/24/outline'

import { Button } from '../ui'

export interface ReportCardProps {
  icon: ComponentType<SVGProps<SVGSVGElement>>
  title: string
  description: string
  /** An extra field the export needs before it can run (a month or week
      picker) -- rendered between the description and the download button. */
  control?: ReactNode
  /** Disables the download button, e.g. while a required control is empty. */
  disabled?: boolean
  /** Omitted for a preview with no CSV export behind it (DECISIONS 097's
      Operations health pack) -- the Download CSV button is left out rather
      than wired to nothing. */
  onDownload?: () => void
  /** Swaps the page's content area for this report's analytics preview
      (DECISIONS 095) -- omitted where no preview is built for this card yet. */
  onPreview?: () => void
}

export function ReportCard({
  icon: Icon,
  title,
  description,
  control,
  disabled = false,
  onDownload,
  onPreview,
}: ReportCardProps) {
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-surface p-5">
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-soft text-primary-600">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <h2 className="text-base font-semibold text-text">{title}</h2>
      <p className="flex-1 text-sm text-text-muted">{description}</p>
      {control}
      <div className="flex flex-col gap-2 sm:flex-row">
        {onDownload && (
          <Button
            variant="outline"
            icon={ArrowDownTrayIcon}
            onClick={onDownload}
            disabled={disabled}
            fullWidth
          >
            Download CSV
          </Button>
        )}
        {onPreview && (
          <Button
            variant="secondary"
            icon={ChartBarSquareIcon}
            onClick={onPreview}
            disabled={disabled}
            fullWidth
          >
            Preview & download PDF
          </Button>
        )}
      </div>
    </div>
  )
}
