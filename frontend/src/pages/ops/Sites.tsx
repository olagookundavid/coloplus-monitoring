import { useMemo, useState } from 'react'
import {
  DocumentArrowUpIcon,
  EyeIcon,
  PencilSquareIcon,
  PlusIcon,
} from '@heroicons/react/24/outline'

import { DashboardPageHeader, ImportSitesModal, SiteFormPanel } from '../../components/dashboard'
import {
  Button,
  DataTable,
  RowActions,
  StatusBadge,
  type Column,
  type RowAction,
} from '../../components/ui'
import { Link, useNavigate } from 'react-router-dom'

import { registrySitePath } from '../../constants'
import { usePermissions, useSiteProfiles } from '../../hooks'
import { POWER_SOURCE_LABELS, type SiteProfile } from '../../types'
import { siteStatusLabel } from '../../utils'

const NO_SITES: SiteProfile[] = []

export function Sites() {
  const { can } = usePermissions()
  const navigate = useNavigate()
  const canManage = can('sites.manage')
  const sitesQuery = useSiteProfiles()
  const sites = sitesQuery.data ?? NO_SITES

  const [createOpen, setCreateOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [editSite, setEditSite] = useState<SiteProfile | null>(null)

  const columns: Column<SiteProfile>[] = useMemo(
    () => [
      {
        header: 'Tenant ID',
        accessor: (site) => site.tenantId,
      },
      {
        header: 'Site ID',
        accessor: (site) => site.siteCode,
      },
      {
        header: 'Name',
        accessor: (site) => site.name,
        cell: (site) => (
          <Link
            to={registrySitePath(site.id)}
            className="font-medium text-text hover:text-primary-700 hover:underline"
          >
            {site.name}
          </Link>
        ),
      },
      {
        header: 'Type',
        accessor: (site) => site.siteType || '—',
      },
      {
        header: 'Region',
        accessor: (site) => site.region || '—',
      },
      {
        header: 'State',
        accessor: (site) => site.state,
      },
      {
        header: 'Power sources',
        accessor: (site) => site.powerSources.join(', '),
        cell: (site) => site.powerSources.map((s) => POWER_SOURCE_LABELS[s]).join(', ') || '—',
      },
      {
        header: 'Status',
        accessor: (site) => site.status,
        cell: (site) => {
          const { label, tone } = siteStatusLabel(site.status)
          return <StatusBadge label={label} tone={tone} />
        },
      },
      {
        header: 'Actions',
        accessor: () => null,
        align: 'right',
        cell: (site) => {
          const actions: RowAction[] = [
            {
              label: 'Open site page',
              icon: EyeIcon,
              onClick: () => navigate(`${registrySitePath(site.id)}?tab=about`),
            },
          ]
          if (canManage) {
            actions.push({
              label: 'Edit',
              icon: PencilSquareIcon,
              onClick: () => setEditSite(site),
            })
          }
          return <RowActions actions={actions} label={`Actions for ${site.name}`} />
        },
      },
    ],
    [canManage, navigate]
  )

  return (
    <div className="flex flex-col gap-6">
      <DashboardPageHeader
        title="Sites"
        subtitle="The site master record: codes, location, power, fuel and reporting rules."
        actions={
          canManage && (
            <>
              <Button
                variant="outline"
                icon={DocumentArrowUpIcon}
                onClick={() => setImportOpen(true)}
              >
                Import CSV
              </Button>
              <Button icon={PlusIcon} onClick={() => setCreateOpen(true)}>
                New site
              </Button>
            </>
          )
        }
      />

      <DataTable
        data={sites}
        columns={columns}
        getRowId={(site) => site.id}
        loading={sitesQuery.isLoading}
        searchPlaceholder="Search Tenant ID, Site ID or name..."
        emptyMessage="No sites yet."
      />

      <SiteFormPanel open={createOpen} onClose={() => setCreateOpen(false)} />

      <SiteFormPanel
        key={editSite?.id}
        open={Boolean(editSite)}
        onClose={() => setEditSite(null)}
        site={editSite ?? undefined}
      />

      <ImportSitesModal open={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  )
}
