import { useMemo, useState } from 'react'
import { BriefcaseIcon, MapPinIcon, UserGroupIcon, XMarkIcon } from '@heroicons/react/24/outline'

import { DashboardPageHeader, StatCard } from '../../components/dashboard'
import { SkeletonStatCards } from '../../components/skeletons'
import {
  Checkbox,
  DataTable,
  IconButton,
  Select,
  StatusBadge,
  Tabs,
  type Column,
} from '../../components/ui'
import {
  useAdminSites,
  useManagedUsers,
  useRoleChoices,
  useUpdateUserSitesMutation,
} from '../../hooks'
import type { AdminSite, ManagedUser } from '../../types'
import { roleLabel, toast } from '../../utils'

const NO_SITES: AdminSite[] = []
const NO_USERS: ManagedUser[] = []

export function SiteAssignments() {
  const sitesQuery = useAdminSites()
  const usersQuery = useManagedUsers()
  const rolesQuery = useRoleChoices()
  const roleChoices = rolesQuery.choices
  const updateSitesMutation = useUpdateUserSitesMutation()

  const [stateFilter, setStateFilter] = useState('all')
  const [needsAttentionOnly, setNeedsAttentionOnly] = useState(false)
  const [pendingSiteId, setPendingSiteId] = useState<string | null>(null)

  const sites = sitesQuery.data ?? NO_SITES
  const users = usersQuery.data ?? NO_USERS
  // Roles are data (DECISIONS 091): the people who take site assignments are the
  // active people in any role that does not reach every site and is not the
  // customer's, whatever the administrator has named those roles. One column per
  // such role that has someone in it.
  const assignableRoles = useMemo(
    () => roleChoices.filter((role) => !role.allSites && !role.customerView),
    [roleChoices]
  )
  // isActive only -- a suspended account keeps its site_ids on the backend
  // (nothing clears them), but shouldn't be offered as, or counted as, assignable here.
  const peopleByRole = useMemo(() => {
    const out = new Map<string, ManagedUser[]>()
    for (const role of assignableRoles) {
      const people = users.filter((u) => u.role === role.id && u.isActive)
      if (people.length > 0) out.set(role.id, people)
    }
    return out
  }, [assignableRoles, users])
  const roleColumns = useMemo(
    () => assignableRoles.filter((role) => peopleByRole.has(role.id)),
    [assignableRoles, peopleByRole]
  )
  const everyone = useMemo(() => [...peopleByRole.values()].flat(), [peopleByRole])

  // A site can have any number of people in each role (user_sites has no
  // per-site limit), so this returns everyone assigned.
  function coveredBy(siteId: string): ManagedUser[] {
    return everyone.filter((p) => p.siteIds?.includes(siteId))
  }
  function needsAttention(site: AdminSite): boolean {
    return coveredBy(site.id).length === 0
  }

  const states = useMemo(() => [...new Set(sites.map((s) => s.state))].sort(), [sites])

  const visibleSites = useMemo(() => {
    let out = sites
    if (stateFilter !== 'all') out = out.filter((s) => s.state === stateFilter)
    if (needsAttentionOnly) out = out.filter(needsAttention)
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps -- needsAttention closes over everyone, already a dep
  }, [sites, stateFilter, needsAttentionOnly, everyone])

  const sitesCovered = sites.filter((s) => !needsAttention(s)).length
  const statesWithoutCover = states.filter((state) =>
    sites.some((s) => s.state === state && needsAttention(s))
  )
  const avgSitesPerPerson =
    everyone.length > 0
      ? everyone.reduce((total, person) => total + (person.siteIds?.length ?? 0), 0) /
        everyone.length
      : 0

  // Adds or removes one person on one site. PATCH /users/:id replaces that
  // person's whole site list, so we send their list with the site added or
  // taken out; nobody else is touched.
  async function changeAssignment(
    roleId: string,
    site: AdminSite,
    person: ManagedUser,
    action: 'add' | 'remove'
  ) {
    const current = person.siteIds ?? []
    const siteIds =
      action === 'add' ? [...current, site.id] : current.filter((id) => id !== site.id)

    setPendingSiteId(`${roleId}:${site.id}`)
    try {
      await updateSitesMutation.mutateAsync({ id: person.id, siteIds })
      toast.success(
        action === 'add'
          ? `${person.name} now covers ${site.name}.`
          : `${person.name} no longer covers ${site.name}.`
      )
    } catch {
      toast.error('Could not update that assignment. Try again.')
    } finally {
      setPendingSiteId(null)
    }
  }

  // Everyone assigned to the site in one role, each removable, plus a picker to
  // add someone else from that role.
  function renderAssignees(roleId: string, roleName: string, site: AdminSite) {
    const pool = peopleByRole.get(roleId) ?? NO_USERS
    const assigned = pool.filter((person) => person.siteIds?.includes(site.id))
    const available = pool.filter((person) => !person.siteIds?.includes(site.id))
    const pending = pendingSiteId === `${roleId}:${site.id}`

    return (
      <div className="flex min-w-48 flex-col gap-1">
        {assigned.length === 0 ? (
          <StatusBadge label="Nobody yet" tone="warning" />
        ) : (
          assigned.map((person) => (
            <div key={person.id} className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-sm text-text">{person.name}</span>
              <IconButton
                icon={XMarkIcon}
                label={`Remove ${person.name} from ${site.name}`}
                disabled={pending}
                onClick={() => void changeAssignment(roleId, site, person, 'remove')}
              />
            </div>
          ))
        )}
        {available.length > 0 && (
          <Select
            value=""
            disabled={pending}
            onChange={(event) => {
              const person = available.find((p) => p.id === event.target.value)
              if (person) void changeAssignment(roleId, site, person, 'add')
            }}
            aria-label={`Add to ${site.name}: ${roleName}`}
            className="w-full"
          >
            <option value="">{assigned.length === 0 ? 'Add someone' : 'Add another'}</option>
            {available.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </Select>
        )}
      </div>
    )
  }

  const columns: Column<AdminSite>[] = useMemo(
    () => [
      { header: 'Site', accessor: (site) => site.customerSiteCode },
      {
        header: 'Name and type',
        accessor: (site) => site.name,
        cell: (site) => (
          <div>
            <p className="font-medium text-text">{site.name}</p>
            <p className="text-xs text-text-muted">{site.siteType}</p>
          </div>
        ),
      },
      { header: 'State', accessor: (site) => site.state },
      ...roleColumns.map((role): Column<AdminSite> => ({
        header: roleLabel(role.id, role.name),
        accessor: (site) =>
          (peopleByRole.get(role.id) ?? NO_USERS)
            .filter((person) => person.siteIds?.includes(site.id))
            .map((person) => person.name)
            .join(', ') || 'Nobody yet',
        cell: (site) => renderAssignees(role.id, roleLabel(role.id, role.name), site),
      })),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cells close over the people, roles and pendingSiteId, already deps
    [roleColumns, peopleByRole, pendingSiteId]
  )

  return (
    <div className="flex flex-col gap-6">
      <DashboardPageHeader
        title="Site assignments"
        subtitle="Decide who covers each site, role by role. A site can have several people in each role. People only see the sites assigned to them; customers get their sites from the Users page."
      />

      {sitesQuery.isLoading || usersQuery.isLoading || rolesQuery.isLoading ? (
        <SkeletonStatCards count={3} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard
            label="Sites with someone assigned"
            value={`${sitesCovered} / ${sites.length}`}
            icon={UserGroupIcon}
            caption={`${sites.length - sitesCovered} with nobody`}
          />
          <StatCard
            label="States with an uncovered site"
            value={statesWithoutCover.length}
            icon={MapPinIcon}
            caption={
              statesWithoutCover.length > 0
                ? statesWithoutCover.join(', ')
                : 'Every site has someone'
            }
          />
          <StatCard
            label="People who can be assigned"
            value={everyone.length}
            icon={BriefcaseIcon}
            caption={`Avg ${avgSitesPerPerson.toFixed(1)} sites each`}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          aria-label="Filter by state"
          items={[
            { value: 'all', label: 'All' },
            ...states.map((state) => ({ value: state, label: state })),
          ]}
          value={stateFilter}
          onChange={setStateFilter}
        />
        <Checkbox
          label="Needs attention only"
          checked={needsAttentionOnly}
          onChange={(event) => setNeedsAttentionOnly(event.target.checked)}
        />
      </div>

      <DataTable
        data={visibleSites}
        columns={columns}
        getRowId={(site) => site.id}
        loading={sitesQuery.isLoading || usersQuery.isLoading || rolesQuery.isLoading}
        searchPlaceholder="Search site code or name..."
        emptyMessage="No sites match this filter."
        rowClassName={(site) => (needsAttention(site) ? 'bg-warning-50' : '')}
      />
    </div>
  )
}
