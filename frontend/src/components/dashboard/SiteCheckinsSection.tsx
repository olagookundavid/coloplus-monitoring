import { useMemo, useState } from 'react'
import { NoSymbolIcon } from '@heroicons/react/24/outline'

import { usePermissions, useSiteCheckins, useVoidCheckinMutation } from '../../hooks'
import { AuthApiError } from '../../services'
import type { RegistryCheckin } from '../../types'
import { formatDateTimeWAT, formatMinutesWords, toast, VOID_REASON_MIN_LENGTH } from '../../utils'
import {
  AlertBanner,
  Button,
  ConfirmDialog,
  ConfirmSummary,
  DataTable,
  Field,
  StatusBadge,
  Textarea,
  type Column,
} from '../ui'

export interface SiteCheckinsSectionProps {
  siteId: string
  siteName: string
  /** YYYY-MM-DD, the period shown. */
  from: string
  to: string
  nowMs: number
  /** Opens "Site is up" for this site. */
  onCheckin?: () => void
}

const NO_CHECKINS: RegistryCheckin[] = []

// A site's check-ins over the period (DECISIONS 106): who vouched for which
// stretch, whether it was entered at the time, and voided ones with their
// reason. Coloplus staff only.
export function SiteCheckinsSection({
  siteId,
  siteName,
  from,
  to,
  nowMs,
  onCheckin,
}: SiteCheckinsSectionProps) {
  const canRecord = usePermissions().can('registry.record')
  const query = useSiteCheckins(siteId, from, to)
  const voidMutation = useVoidCheckinMutation()
  const [voiding, setVoiding] = useState<RegistryCheckin | null>(null)
  const [reason, setReason] = useState('')
  const data = query.data
  const checkins = data?.checkins ?? NO_CHECKINS
  const overdue = data?.dueAt ? Date.parse(data.dueAt) < nowMs : false

  const columns = useMemo<Column<RegistryCheckin>[]>(
    () => [
      {
        header: 'Vouched UP',
        accessor: (c) => c.coversFrom,
        cell: (c) => (
          <div className="min-w-52">
            <p
              className={`text-sm font-medium ${c.state === 'voided' ? 'text-text-muted line-through' : 'text-text'}`}
            >
              {formatDateTimeWAT(c.coversFrom)} to {formatDateTimeWAT(c.coversTo)}
            </p>
            <p className="mt-0.5 text-xs text-text-muted">
              {formatMinutesWords((Date.parse(c.coversTo) - Date.parse(c.coversFrom)) / 60_000)}
              {c.clamped ? ' · cut to 48 hours' : ''}
            </p>
          </div>
        ),
      },
      {
        header: 'Entered',
        accessor: (c) => c.enteredAt,
        cell: (c) => (
          <div className="min-w-40">
            <p className="text-sm text-text">{formatDateTimeWAT(c.enteredAt)}</p>
            <p className="mt-0.5 text-xs text-text-muted">
              {c.enteredByName ?? '—'}
              {c.live ? '' : ' · after the fact'}
            </p>
          </div>
        ),
      },
      {
        header: 'Status',
        accessor: (c) => c.state,
        cell: (c) =>
          c.state === 'voided' ? (
            <div className="min-w-36">
              <StatusBadge label="Voided" tone="neutral" />
              {c.voidReason && <p className="mt-0.5 text-xs text-text-muted">{c.voidReason}</p>}
            </div>
          ) : (
            <StatusBadge
              label={c.live ? 'On time' : 'Late'}
              tone={c.live ? 'success' : 'warning'}
            />
          ),
      },
      {
        header: 'Actions',
        accessor: () => null,
        align: 'right',
        cell: (c) =>
          canRecord && c.state === 'active' ? (
            <Button
              variant="outline"
              size="sm"
              icon={NoSymbolIcon}
              className="min-h-11"
              onClick={() => {
                setReason('')
                setVoiding(c)
              }}
            >
              Void
            </Button>
          ) : null,
      },
    ],
    [canRecord]
  )

  async function confirmVoid() {
    if (!voiding) return
    try {
      await voidMutation.mutateAsync({ id: voiding.id, reason: reason.trim() })
      toast.success('Check-in voided. That time is unverified again; it still reads UP.')
      setVoiding(null)
    } catch (err) {
      toast.error(err instanceof AuthApiError ? err.message : 'Could not void this check-in.')
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-text">Check-ins</h3>
          <p className="text-sm text-text-muted">
            {data?.trackedUntil
              ? `Checked in up to ${formatDateTimeWAT(data.trackedUntil)}. ${
                  data.dueAt
                    ? overdue
                      ? `The next update was due at ${formatDateTimeWAT(data.dueAt)}.`
                      : `The next update is due by ${formatDateTimeWAT(data.dueAt)}.`
                    : ''
                }`
              : 'This site has never been checked in. Its time reads UP but nobody has vouched for it.'}
          </p>
          {overdue && <StatusBadge label="Update overdue" tone="warning" className="mt-1" />}
        </div>
        {onCheckin && (
          <Button variant="success" onClick={onCheckin}>
            Site is up
          </Button>
        )}
      </div>

      {query.isError ? (
        <AlertBanner
          tone="warning"
          title="Could not load the check-ins."
          description={
            query.error instanceof AuthApiError ? query.error.message : 'Try again in a moment.'
          }
        />
      ) : (
        <DataTable
          data={checkins}
          columns={columns}
          getRowId={(c) => c.id}
          loading={query.isLoading}
          searchable={false}
          compact
          pageSize={10}
          emptyMessage="No check-ins in this period."
        />
      )}

      <ConfirmDialog
        open={Boolean(voiding)}
        title="Void this check-in?"
        description="The time it covered becomes unverified again. It still reads UP everywhere. Downtime entered with it is voided on its own, from the Changes tab."
        tone="warning"
        icon={NoSymbolIcon}
        confirmLabel="Void check-in"
        pending={voidMutation.isPending}
        body={
          voiding ? (
            <div className="flex flex-col gap-3">
              <ConfirmSummary
                title={siteName}
                meta="WAT"
                rows={[
                  {
                    label: 'Vouched UP',
                    value: `${formatDateTimeWAT(voiding.coversFrom)} to ${formatDateTimeWAT(voiding.coversTo)}`,
                  },
                ]}
              />
              <Field
                label="Why is it being voided?"
                htmlFor="void-checkin-reason"
                hint={`At least ${VOID_REASON_MIN_LENGTH} characters.`}
              >
                <Textarea
                  id="void-checkin-reason"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </Field>
            </div>
          ) : undefined
        }
        confirmDisabled={reason.trim().length < VOID_REASON_MIN_LENGTH}
        onConfirm={() => void confirmVoid()}
        onCancel={() => setVoiding(null)}
      />
    </div>
  )
}
