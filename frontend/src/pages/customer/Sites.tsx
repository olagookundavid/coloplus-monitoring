import { useMemo, useState } from 'react'
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline'

import {
  CONDITION_FILTER_OPTIONS,
  DashboardFilterBar,
  DashboardPageHeader,
  NO_SITES,
  periodToDateRange,
  SITE_COLUMNS,
  SiteAttentionBanner,
} from '../../components/dashboard'
import { AlertBanner, DataTable, Select } from '../../components/ui'
import { registrySitePath } from '../../constants'
import { usePortfolioOverview } from '../../hooks'
import type { PortfolioSite } from '../../types'
import { useDashboardFilters } from './CustomerLayout'

export function Sites() {
  const { region, setRegion, period, setPeriod, quality, setQuality } = useDashboardFilters()
  const [conditionFilter, setConditionFilter] = useState<
    PortfolioSite['condition'] | 'All conditions'
  >('All conditions')

  const sitesQuery = usePortfolioOverview({
    region,
    quality: (quality || undefined) as 'good' | 'fair' | 'poor' | undefined,
    ...periodToDateRange(period),
  })
  const sites = sitesQuery.data?.sites ?? NO_SITES

  const filteredSites = useMemo(() => {
    if (conditionFilter === 'All conditions') return sites
    return sites.filter((site) => site.condition === conditionFilter)
  }, [sites, conditionFilter])

  return (
    <div className="flex flex-col gap-6">
      <DashboardPageHeader
        eyebrow="Site operations"
        title="Your site portfolio"
        subtitle="Explore site condition, incidents, disputes and commissioning status."
      />

      <DashboardFilterBar
        region={region}
        onRegionChange={setRegion}
        regionOptions={sitesQuery.data?.regions ?? []}
        period={period}
        onPeriodChange={setPeriod}
        quality={quality}
        onQualityChange={setQuality}
        isoTimestamp={sitesQuery.data?.generatedAt}
      />

      {quality && (
        <AlertBanner
          tone="info"
          icon={ExclamationTriangleIcon}
          title={`Showing ${quality}-quality sites only.`}
          description="The counts and totals above still cover every site."
        />
      )}

      <SiteAttentionBanner sites={sites} />

      <div>
        <div className="mb-3 flex items-center gap-2">
          <h2 className="text-base font-semibold text-text">Site performance</h2>
          <span className="rounded-full bg-surface-subtle px-2.5 py-1 text-xs font-medium text-text-muted">
            {filteredSites.length} {filteredSites.length === 1 ? 'site' : 'sites'}
          </span>
        </div>
        <DataTable
          data={filteredSites}
          columns={SITE_COLUMNS}
          getRowId={(site) => site.id}
          loading={sitesQuery.isLoading}
          getRowHref={(site) => registrySitePath(site.id)}
          searchPlaceholder="Search sites or ID..."
          emptyMessage="No sites match this filter."
          headerActions={
            <Select
              value={conditionFilter}
              onChange={(event) =>
                setConditionFilter(
                  event.target.value as PortfolioSite['condition'] | 'All conditions'
                )
              }
              aria-label="Filter by condition"
              className="w-48"
            >
              {CONDITION_FILTER_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </Select>
          }
        />
      </div>
    </div>
  )
}
