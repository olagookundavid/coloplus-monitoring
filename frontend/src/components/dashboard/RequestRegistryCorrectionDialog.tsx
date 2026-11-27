import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { PencilSquareIcon } from '@heroicons/react/24/outline'

import { ROUTES } from '../../constants'
import { useStartReportCorrectionMutation } from '../../hooks'
import { AuthApiError } from '../../services'
import { formatDayHeading, toast } from '../../utils'
import { ConfirmDialog, ConfirmSummary, Field, Textarea } from '../ui'

export interface RequestRegistryCorrectionDialogProps {
  open: boolean
  onClose: () => void
  siteName: string
  /** The approved day's report and date (yyyy-mm-dd). */
  reportId: string
  date: string
}

// "Request correction" for an approved day whose registry entries changed. It
// opens a correction of that report built from the registry as it stands now;
// the original stays on file until a second person approves the correction.
// Mount it only while open (the parent keys it), so the reason starts empty.
export function RequestRegistryCorrectionDialog({
  open,
  onClose,
  siteName,
  reportId,
  date,
}: RequestRegistryCorrectionDialogProps) {
  const navigate = useNavigate()
  const mutation = useStartReportCorrectionMutation()
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function confirm() {
    const trimmed = reason.trim()
    if (trimmed.length < 5) {
      setError('Say why the day is being corrected.')
      return
    }
    setError(null)
    try {
      await mutation.mutateAsync({ reportId, reason: trimmed })
      toast.success('Correction opened from the registry. Check it and submit it from Corrections.')
      onClose()
      navigate(ROUTES.OPS_CORRECTIONS)
    } catch (err) {
      setError(err instanceof AuthApiError ? err.message : 'Could not open the correction.')
    }
  }

  return (
    <ConfirmDialog
      open={open}
      title="Request a correction for this day?"
      description="It is built from the registry as it stands now. The approved report stays on file, and a second person approves the correction before anything changes."
      tone="warning"
      icon={PencilSquareIcon}
      confirmLabel="Open correction"
      pending={mutation.isPending}
      maxWidth="md"
      body={
        <div className="flex flex-col gap-3">
          <ConfirmSummary title={siteName} meta={formatDayHeading(date)} rows={[]} />
          <Field
            label="Why is it being corrected?"
            htmlFor="registry-correction-reason"
            error={error ?? undefined}
          >
            <Textarea
              id="registry-correction-reason"
              value={reason}
              invalid={error !== null}
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
        </div>
      }
      onConfirm={() => void confirm()}
      onCancel={onClose}
    />
  )
}
