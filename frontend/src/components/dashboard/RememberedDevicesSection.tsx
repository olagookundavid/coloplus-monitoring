import { ComputerDesktopIcon, DevicePhoneMobileIcon } from '@heroicons/react/24/outline'

import { useRememberedDevices } from '../../hooks'
import { AuthApiError } from '../../services'
import type { RememberedDevice } from '../../types'
import { describeUserAgent, formatDateTimeWAT, isMobileUserAgent } from '../../utils'
import { Button, Spinner, StatusBadge } from '../ui'

export interface RememberedDevicesSectionProps {
  userId: string
  /** Asks the caller to confirm forgetting this device; the confirm dialog
      lives outside the Security modal (frontend/CLAUDE.md §7). */
  onForget: (device: RememberedDevice) => void
}

const NO_DEVICES: RememberedDevice[] = []

// "Your remembered devices" (DECISIONS 105): the browsers that skip the
// authenticator code at sign-in, with a way to forget each one.
export function RememberedDevicesSection({ userId, onForget }: RememberedDevicesSectionProps) {
  const devicesQuery = useRememberedDevices(userId)
  const devices = devicesQuery.data ?? NO_DEVICES
  const needsSetup = devicesQuery.error instanceof AuthApiError && devicesQuery.error.status === 403

  return (
    <section aria-labelledby="remembered-devices-heading" className="flex flex-col gap-3">
      <div>
        <h3 id="remembered-devices-heading" className="text-sm font-semibold text-text">
          Your remembered devices
        </h3>
        <p className="mt-1 text-sm text-text-muted">
          These browsers skip the authenticator code at sign-in until the date shown; the password
          is still asked every time. Changing or resetting your password, or a reset of your
          two-step verification, forgets every one of them.
        </p>
      </div>

      {devicesQuery.isLoading ? (
        <p className="flex items-center gap-2 text-sm text-text-muted">
          <Spinner />
          Loading your devices
        </p>
      ) : needsSetup ? (
        <p className="text-sm text-text-muted">
          Finish setting up two-step verification first; then you can choose to remember a browser.
        </p>
      ) : devicesQuery.isError ? (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-text-muted">
            {devicesQuery.error instanceof AuthApiError
              ? devicesQuery.error.message
              : 'Could not load your remembered devices.'}
          </p>
          <Button variant="outline" onClick={() => void devicesQuery.refetch()}>
            Try again
          </Button>
        </div>
      ) : devices.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-3 text-sm text-text-muted">
          No browser is remembered. When you next sign in, tick &ldquo;Remember this device for 3
          months&rdquo; before entering your code, and that browser won&rsquo;t ask for the code
          again until then.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {devices.map((device) => {
            const Icon = isMobileUserAgent(device.label)
              ? DevicePhoneMobileIcon
              : ComputerDesktopIcon
            return (
              <li
                key={device.id}
                className="flex flex-col gap-3 rounded-lg border border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <Icon className="mt-0.5 h-5 w-5 shrink-0 text-text-muted" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-text">
                      <span className="break-words">{describeUserAgent(device.label)}</span>
                      {device.current && <StatusBadge label="This browser" tone="info" />}
                    </p>
                    <p className="mt-0.5 text-xs text-text-muted">
                      Remembered {formatDateTimeWAT(device.createdAt)} WAT
                    </p>
                    <p className="text-xs text-text-muted">
                      {device.lastUsedAt
                        ? `Last skipped the code ${formatDateTimeWAT(device.lastUsedAt)} WAT`
                        : 'Has not skipped the code yet'}
                    </p>
                    <p className="text-xs text-text-muted">
                      Asks for a code again from {formatDateTimeWAT(device.expiresAt)} WAT
                    </p>
                  </div>
                </div>
                <Button variant="outline" className="shrink-0" onClick={() => onForget(device)}>
                  Forget
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
