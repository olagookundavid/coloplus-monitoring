import { useState } from 'react'
import { KeyIcon, NoSymbolIcon } from '@heroicons/react/24/outline'

import { RegenerateRecoveryCodesModal } from '../auth'
import { useAuth } from '../../contexts'
import { useForgetDeviceMutation } from '../../hooks'
import { AuthApiError } from '../../services'
import type { RememberedDevice, User } from '../../types'
import { describeUserAgent, formatDateTimeWAT, toast } from '../../utils'
import { Button, ConfirmDialog, ConfirmSummary, Modal, StatusBadge } from '../ui'
import { RememberedDevicesSection } from './RememberedDevicesSection'

export interface SecurityModalProps {
  user: User
  open: boolean
  onClose: () => void
}

export function SecurityModal({ user, open, onClose }: SecurityModalProps) {
  const { mfaSetupRequired } = useAuth()
  const [regenerateOpen, setRegenerateOpen] = useState(false)
  const [pendingForget, setPendingForget] = useState<RememberedDevice | null>(null)
  const forgetMutation = useForgetDeviceMutation()

  async function handleForget() {
    if (!pendingForget) return
    const name = describeUserAgent(pendingForget.label)
    try {
      await forgetMutation.mutateAsync(pendingForget.id)
      toast.success(`${name} will ask for a code at its next sign-in.`)
    } catch (error) {
      toast.error(
        error instanceof AuthApiError ? error.message : 'Could not forget that device. Try again.'
      )
    } finally {
      setPendingForget(null)
    }
  }

  return (
    <>
      <Modal open={open} onClose={onClose} title="Security and 2-step verification" maxWidth="lg">
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-text">Two-step verification</p>
              <p className="text-sm text-text-muted">
                {user.mfaEnabled ? 'Your account is enrolled.' : 'Not required for your account.'}
              </p>
            </div>
            <StatusBadge
              label={user.mfaEnabled ? 'On' : 'Off'}
              tone={user.mfaEnabled ? 'success' : 'neutral'}
            />
          </div>

          {user.mfaEnabled && (
            <Button
              variant="outline"
              icon={KeyIcon}
              onClick={() => {
                onClose()
                setRegenerateOpen(true)
              }}
            >
              Regenerate recovery codes
            </Button>
          )}

          {mfaSetupRequired ? (
            <p className="border-t border-border pt-4 text-sm text-text-muted">
              Finish setting up two-step verification first; then you can choose to remember a
              browser.
            </p>
          ) : (
            user.mfaEnabled && (
              <div className="border-t border-border pt-4">
                <RememberedDevicesSection userId={user.id} onForget={setPendingForget} />
              </div>
            )
          )}
        </div>
      </Modal>

      <RegenerateRecoveryCodesModal
        open={regenerateOpen}
        onClose={() => setRegenerateOpen(false)}
      />

      <ConfirmDialog
        open={pendingForget !== null}
        title="Forget this device?"
        description="At its next sign-in that browser will ask for your authenticator code again. Nobody is signed out now."
        body={
          pendingForget && (
            <ConfirmSummary
              title={describeUserAgent(pendingForget.label)}
              meta={pendingForget.current ? 'This browser' : undefined}
              rows={[
                {
                  label: 'Remembered',
                  value: `${formatDateTimeWAT(pendingForget.createdAt)} WAT`,
                },
                {
                  label: 'Would ask again from',
                  value: `${formatDateTimeWAT(pendingForget.expiresAt)} WAT`,
                },
              ]}
            />
          )
        }
        confirmLabel="Forget device"
        tone="warning"
        icon={NoSymbolIcon}
        pending={forgetMutation.isPending}
        onConfirm={() => void handleForget()}
        onCancel={() => setPendingForget(null)}
      />
    </>
  )
}
