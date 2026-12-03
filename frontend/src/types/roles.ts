// Roles and access (backend GET /roles, PUT /roles/:id/permissions,
// PUT /roles/:id/mfa). An administrator chooses what each role may see and do;
// the code only ever checks permissions, never a role name.

export interface RoleAccessRow {
  id: string
  name: string
  /** Everyone in the role must set up two-step sign-in. */
  mfaRequired: boolean
  /** How many people hold the role. */
  userCount: number
  /** The ids of the permissions the role holds. */
  permissions: string[]
  /** A role the system started with: it can be renamed and changed, never deleted. */
  builtin: boolean
  /** False when the role cannot be deleted; `whyNot` says why. */
  deletable: boolean
  whyNot?: string
}

export interface PermissionDefinition {
  id: string
  /** What it lets a person do, in plain words. */
  description: string
  /** The section it is listed under. */
  group: string
  /** Fixed by the system: shown, but it cannot be changed here. */
  locked: boolean
}

export interface RolesAccess {
  roles: RoleAccessRow[]
  permissions: PermissionDefinition[]
}

/** A new role: its name, and optionally another role to start from. */
export interface NewRole {
  name: string
  copyFrom?: string
}

/** One role's staged change: the full permission list to save and/or the new
    two-step requirement. A field that did not change is left out. */
export interface RoleAccessChange {
  roleId: string
  permissions?: string[]
  mfaRequired?: boolean
}
