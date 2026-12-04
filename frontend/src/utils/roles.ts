/** A role's name for a screen: the name the server gave, or, when it gave none,
    its id read as words ("field_service_engineer" becomes "Field service
    engineer"). Roles are data the administrator manages, so no list lives here. */
export function roleLabel(role: string, roleName?: string | null): string {
  const name = roleName?.trim()
  if (name) return name
  const words = role.replace(/_/g, ' ').trim()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : role
}
