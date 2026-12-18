export interface ReportSectionHeaderProps {
  title: string
}

// A solid-color band carrying a short, uppercase section title -- the
// dashboard-report look the owner asked for (a reference image of section
// bands like "OVERALL TRAFFIC," "BACKLINKS"), in the app's own brand teal
// rather than that image's palette. Used in place of a bare heading to chunk
// Past reports and the Exports tab's PDF previews into named sections, on
// screen and in print alike.
export function ReportSectionHeader({ title }: ReportSectionHeaderProps) {
  return (
    <div
      className="rounded-md bg-primary-700 px-3 py-1.5 print:break-inside-avoid"
      role="heading"
      aria-level={3}
    >
      <span className="text-xs font-semibold tracking-wider text-white uppercase">{title}</span>
    </div>
  )
}
