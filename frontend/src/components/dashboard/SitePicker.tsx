import type { RegistryBoardSite } from '../../types'
import { MultiSelectDropdown } from '../ui'

export interface SitePickerProps {
  id: string
  sites: RegistryBoardSite[]
  /** The ids chosen; empty means every site. */
  value: string[]
  onChange: (ids: string[]) => void
  /** The most the server takes in one question. */
  max: number
}

// Choose one site, several, or none (all), with a search box and ticks.
export function SitePicker({ id, sites, value, onChange, max }: SitePickerProps) {
  return (
    <MultiSelectDropdown
      id={id}
      options={sites.map((site) => ({
        id: site.siteId,
        label: site.siteName,
        hint: [site.state, site.customerSiteCode].filter(Boolean).join(' · ') || undefined,
      }))}
      value={value}
      onChange={onChange}
      max={max}
      emptyLabel="All sites"
      emptyHelp="Nothing ticked: all sites"
      noun={{ one: 'site', many: 'sites' }}
      searchLabel="Find a site or state"
    />
  )
}
