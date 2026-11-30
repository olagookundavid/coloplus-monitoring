import type { RegistryDay } from '../../types'
import { formatDateTimeWAT, formatDayHeading } from '../../utils'
import { StatusBadge } from '../ui'

export interface RegistryDayBadgesProps {
  day: Pick<RegistryDay, 'carriedOverFrom' | 'continuesNextDay' | 'revision' | 'revisedAt'>
}

// What is special about a closed day, in words: an outage that began on an
// earlier day, one still going at midnight, or a day revised after it closed.
// Text with a dot, never colour alone. Each badge is left out until the
// backend says so, so an older response simply shows none.
export function RegistryDayBadges({ day }: RegistryDayBadgesProps) {
  const revised = (day.revision ?? 1) > 1
  return (
    <>
      {day.carriedOverFrom && (
        <StatusBadge
          label={`Carried over from ${formatDayHeading(day.carriedOverFrom)}`}
          tone="warning"
        />
      )}
      {day.continuesNextDay && <StatusBadge label="Continues next day" tone="warning" />}
      {revised && (
        <StatusBadge
          label={day.revisedAt ? `Revised ${formatDateTimeWAT(day.revisedAt)}` : 'Revised'}
          tone="info"
        />
      )}
    </>
  )
}
