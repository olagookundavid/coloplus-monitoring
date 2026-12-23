import { useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowsPointingInIcon, ArrowsPointingOutIcon } from '@heroicons/react/24/outline'

import { useDialogLifecycle } from './dialogBehavior'
import { IconButton } from './IconButton'

export interface ChartFullscreenProps {
  title: string
  subtitle?: ReactNode
  /** The chart, sized to fill whatever space it's given — only rendered while open. */
  children: ReactNode
}

/** A maximize button for a chart's own card header: opens that same chart
    full screen over a blurred backdrop, for a closer look, then closes on
    Escape, the backdrop, or its own button — the same dialog behavior Modal
    and SidePanel already share. */
export function ChartFullscreen({ title, subtitle, children }: ChartFullscreenProps) {
  const [open, setOpen] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const { handleKeyDown } = useDialogLifecycle(open, dialogRef, () => setOpen(false))

  return (
    <>
      <IconButton icon={ArrowsPointingOutIcon} label="View chart full screen" onClick={() => setOpen(true)} />
      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
            onClick={() => setOpen(false)}
          >
            <div
              ref={dialogRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              tabIndex={-1}
              onClick={(event) => event.stopPropagation()}
              onKeyDown={handleKeyDown}
              className="flex h-[calc(100dvh-2rem)] w-full max-w-6xl flex-col rounded-lg bg-surface shadow-xl focus:outline-none"
            >
              <div className="flex items-start justify-between gap-4 border-b border-border p-4 sm:p-6">
                <div className="min-w-0">
                  <h2 id={titleId} className="text-lg font-bold text-text sm:text-xl">
                    {title}
                  </h2>
                  {subtitle && (
                    <p className="mt-1 text-sm text-text-muted">{subtitle}</p>
                  )}
                </div>
                <IconButton
                  icon={ArrowsPointingInIcon}
                  label="Exit full screen"
                  variant="secondary"
                  onClick={() => setOpen(false)}
                  className="shrink-0 border border-border"
                />
              </div>
              <div className="min-w-0 flex-1 p-4 sm:p-6">{children}</div>
            </div>
          </div>,
          document.body
        )}
    </>
  )
}
