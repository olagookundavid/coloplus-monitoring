import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRightOnRectangleIcon } from '@heroicons/react/24/outline'

import { DashboardPageHeader } from '../../components/dashboard'
import { Button, ConfirmDialog, ConfirmSummary, Tabs } from '../../components/ui'
import { ROUTES } from '../../constants'
import { useAuth } from '../../contexts'
import { useLogoutEveryoneMutation, usePermissions } from '../../hooks'
import { AuthApiError } from '../../services'
import { toast } from '../../utils'

type SettingsSection = 'security' | 'approvals' | 'reporting'

interface SettingsFact {
  label: string
  description: string
}

const SECTIONS: Array<{ value: SettingsSection; label: string; facts: SettingsFact[] }> = [
  {
    value: 'security',
    label: 'Security',
    facts: [
      {
        label: 'Two-step verification',
        description:
          "Required for administrators; the administrator can require it of any other role under Roles and access. An account in a role that requires it, and that hasn't enrolled yet, holds no other permissions until it does. Anyone who has turned it on is asked for the code at every sign-in.",
      },
      {
        label: 'Session timeout',
        description: 'Set in deployment configuration, not shown or changed here.',
      },
      {
        label: 'Account lockout',
        description:
          'A fixed number of failed sign-in attempts locks an account for a short period before it can try again.',
      },
    ],
  },
  {
    value: 'approvals',
    label: 'Approval rules',
    facts: [
      {
        label: 'Separate approver required',
        description:
          'Whoever submits a publication, correction or formula change can never approve it. Enforced by the database — this cannot be turned off.',
      },
      {
        label: 'Estimates labelled for the customer',
        description:
          'Formula-based and estimated values are always shown as estimates, never as a meter reading. This cannot be turned off.',
      },
    ],
  },
  {
    value: 'reporting',
    label: 'Reporting',
    facts: [
      {
        label: 'Time zone',
        description:
          'Africa/Lagos (WAT) — used for every date, deadline and timestamp in this console.',
      },
    ],
  },
]

export function Settings() {
  const navigate = useNavigate()
  const { logout } = useAuth()
  const { can } = usePermissions()
  const logoutEveryoneMutation = useLogoutEveryoneMutation()
  const [section, setSection] = useState<SettingsSection>('security')
  const [confirmSignOutAll, setConfirmSignOutAll] = useState(false)
  const active = SECTIONS.find((s) => s.value === section) ?? SECTIONS[0]!
  // The server checks the same permission (DECISIONS 072); this only hides
  // the button from people who would be refused.
  const canSignEverybodyOut = can('roles.manage')

  // Every session ends, this one too: clear it the way Log out does and go to
  // the sign-in page.
  async function handleSignEverybodyOut() {
    try {
      const accounts = await logoutEveryoneMutation.mutateAsync()
      toast.success(`Signed out ${accounts} ${accounts === 1 ? 'account' : 'accounts'}`)
      setConfirmSignOutAll(false)
      await logout()
      navigate(ROUTES.LOGIN, { replace: true })
    } catch (error) {
      toast.error(
        error instanceof AuthApiError ? error.message : 'Could not sign everybody out. Try again.'
      )
      setConfirmSignOutAll(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <DashboardPageHeader
        title="Settings"
        subtitle="How sign-in, approval and reporting rules work in this console: these are fixed system rules, not settings you can change here. The one action is signing everybody out, under Security."
      />

      <Tabs<SettingsSection>
        aria-label="Settings sections"
        items={SECTIONS.map((s) => ({ value: s.value, label: s.label }))}
        value={section}
        onChange={setSection}
      />

      <div className="flex flex-col gap-4">
        <div className="rounded-lg border border-border bg-surface p-5 sm:p-6">
          <h2 className="text-lg font-bold text-text">{active.label}</h2>
          <dl className="mt-4 divide-y divide-border">
            {active.facts.map((fact) => (
              <div key={fact.label} className="py-4 first:pt-0 last:pb-0">
                <dt className="font-medium text-text">{fact.label}</dt>
                <dd className="mt-1 text-sm text-text-muted">{fact.description}</dd>
              </div>
            ))}
          </dl>
        </div>

        {section === 'security' && canSignEverybodyOut && (
          <div className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-text">Sign everybody out</h2>
              <p className="mt-1 text-sm text-text-muted">
                Ends every session at once, yours included, so everyone signs in again. Use it after
                a change to who may see what, or if a sign-in may have leaked. Remembered devices
                are forgotten too, so everyone with two-step verification enters a code again.
              </p>
            </div>
            <Button
              variant="danger"
              icon={ArrowRightOnRectangleIcon}
              className="shrink-0"
              onClick={() => setConfirmSignOutAll(true)}
            >
              Sign everybody out
            </Button>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmSignOutAll}
        title="Sign everybody out?"
        description="Every person's session ends now, including yours: you will be taken to the sign-in page. How many accounts are signed out is only known once it is done."
        body={
          <ConfirmSummary
            title="Every account"
            meta="All roles, all sites. Each person signs in again with their password, and with their code if they use two-step verification."
          />
        }
        confirmLabel="Sign everybody out"
        tone="danger"
        icon={ArrowRightOnRectangleIcon}
        pending={logoutEveryoneMutation.isPending}
        onConfirm={() => void handleSignEverybodyOut()}
        onCancel={() => setConfirmSignOutAll(false)}
      />
    </div>
  )
}
