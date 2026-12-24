import { DashboardPageHeader } from '../../components/dashboard'
import { DataTable, type Column } from '../../components/ui'
import { registrySitePath } from '../../constants'
import { useAdminSites } from '../../hooks'
import type { AdminSite } from '../../types'

const NO_SITES: AdminSite[] = []

const COLUMNS: Column<AdminSite>[] = [
  {
    header: 'Site',
    accessor: (site) => site.name,
    cell: (site) => (
      <div className="min-w-40">
        <p className="font-medium text-text">{site.name}</p>
        <p className="mt-0.5 text-xs text-text-muted">{site.tenantId}</p>
      </div>
    ),
  },
  { header: 'Type', accessor: (site) => site.siteType || '—' },
  { header: 'Region', accessor: (site) => site.region },
  { header: 'State', accessor: (site) => site.state },
]

// Every site in the supervisor's scope. Each opens the site's own page, where
// its condition, incidents, acceptance (the Acceptance tab, Coloplus's side of
// it included), fuel and settings all live (DECISIONS 108).
export function SupervisorSites() {
  const sitesQuery = useAdminSites()
  const sites = sitesQuery.data ?? NO_SITES

  return (
    <div className="flex flex-col gap-6">
      <DashboardPageHeader
        title="Sites"
        subtitle="Every site in your scope. Open one for its report, acceptance, fuel and settings."
      />

      <DataTable
        data={sites}
        columns={COLUMNS}
        getRowId={(site) => site.id}
        getRowHref={(site) => registrySitePath(site.id)}
        loading={sitesQuery.isLoading}
        searchPlaceholder="Search site code or name..."
        emptyMessage="No sites in your scope yet."
      />
    </div>
  )
}
