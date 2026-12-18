export interface ReportPrintHeaderProps {
  title: string
  /** What the report covers -- site/region scope and the period (frontend/CLAUDE.md §13). */
  scope: string
  /** Data basis and the missing-data convention, in one sentence. */
  basis: string
}

// The once-per-surface disclosure of scope, data basis and the time standard
// (frontend/CLAUDE.md §13) every PDF report template carries. DECISIONS 096:
// this is now the only on-screen context on the page (ExportPrintView owns
// the Back/Print toolbar above it), so it is always visible, not print-only
// as it was when this same information doubled as a print-only heading
// inside an on-screen filter page.
export function ReportPrintHeader({ title, scope, basis }: ReportPrintHeaderProps) {
  return (
    <section className="flex flex-col gap-1 border-b border-border pb-3" aria-label="Report details">
      <h2 className="text-lg font-semibold text-text">{title}</h2>
      <p className="text-sm text-text">{scope}</p>
      <p className="text-sm text-text-muted">
        {basis} Blank values are unavailable, never zero. Times are Lagos time (WAT, UTC+1).
      </p>
    </section>
  )
}
