import type { SiteRef } from './adminSite'

// A role is data the administrator manages (DECISIONS 091): its id is whatever the
// server holds and its name is what people see (`roleName`), so nothing here
// lists roles. Use `roleLabel()` from utils to spell one.
export type StaffRole = string

// The admin's view of *another* account — distinct from types/auth.ts's
// `User`, which is the signed-in session's own shape from /auth/me.
// `siteIds` is always present (both the list and single-user fetches return
// it, batch-loaded server-side); still optional here since an admin's own
// row carries none. `sites` names the same assignment, same order.
export interface ManagedUser {
  id: string
  email: string
  name: string
  role: StaffRole
  /** The role's name as it stands now. */
  roleName?: string
  isActive: boolean
  invited: boolean
  mfaEnabled: boolean
  lastLoginAt?: string
  siteIds?: string[]
  sites?: SiteRef[]
}
