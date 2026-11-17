import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'

import { ROUTES } from '../../constants'
import { useAuth } from '../../contexts'
import { MainLoader } from '../ui'

export function RequireAuth({ children }: { children: ReactNode }) {
  const { status, mfaSetupRequired } = useAuth()
  const location = useLocation()

  if (status === 'loading') {
    return <MainLoader />
  }

  // Carries the attempted page as router state so Login can return the
  // user there after re-authenticating — reached on first load with no
  // session, and on a session expiring mid-use (services/api.ts's
  // interceptor flips status here the same way).
  if (status === 'unauthenticated') {
    return <Navigate to={ROUTES.LOGIN} replace state={{ from: location }} />
  }

  // The backend grants no permissions until a required MFA enrollment is
  // complete — nothing in the permissioned route tree is usable until then.
  if (mfaSetupRequired) {
    return <Navigate to={ROUTES.MFA_SETUP} replace />
  }

  return <>{children}</>
}
