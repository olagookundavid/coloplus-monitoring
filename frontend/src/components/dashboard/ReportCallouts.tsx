import type { ReportCallout } from '../../utils'

export interface ReportCalloutsProps {
  items: ReportCallout[]
}

const DOT_CLASS: Record<NonNullable<ReportCallout['tone']>, string> = {
  success: 'bg-primary',
  warning: 'bg-warning',
  danger: 'bg-danger',
  neutral: 'bg-slate-400',
  info: 'bg-sky-500',
}

// A row of short callout chips: a label, one bold figure and an optional
// one-line sub-detail -- never a paragraph (DECISIONS 095, the mockup review:
// "more charts, less text"). Used on Past reports and the Exports tab's PDF
// previews, on screen and in print alike.
export function ReportCallouts({ items }: ReportCalloutsProps) {
  if (items.length === 0) return null
  return (
    <div className="flex flex-wrap gap-3 print:break-inside-avoid" role="list" aria-label="Key figures">
      {items.map((item, index) => (
        <div
          key={`${item.label}-${index}`}
          role="listitem"
          className="flex min-w-[11rem] flex-1 items-start gap-2.5 rounded-lg border border-border bg-surface px-4 py-3"
        >
          <span
            className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${DOT_CLASS[item.tone ?? 'neutral']}`}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="text-xs font-medium tracking-wide text-text-muted uppercase">
              {item.label}
            </p>
            <p className="truncate text-base font-semibold text-text">{item.value}</p>
            {item.sub && <p className="truncate text-xs text-text-muted">{item.sub}</p>}
          </div>
        </div>
      ))}
    </div>
  )
}
