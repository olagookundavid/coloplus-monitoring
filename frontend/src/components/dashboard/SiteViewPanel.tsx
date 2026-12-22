import type { ReactNode } from 'react'

import { POWER_SOURCE_LABELS, type SiteProfile } from '../../types'
import { formatDateTimeWAT, siteStatusLabel } from '../../utils'
import { SidePanel, StatusBadge } from '../ui'

export interface SiteViewPanelProps {
  site: SiteProfile | null
  open: boolean
  onClose: () => void
}

const NOT_SET = '—'

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="text-sm font-medium text-text sm:text-right">{value}</dd>
    </div>
  )
}

function minutesToTime(minutes: number): string {
  const h = Math.floor(minutes / 60)
    .toString()
    .padStart(2, '0')
  const m = (minutes % 60).toString().padStart(2, '0')
  return `${h}:${m}`
}

function serviceWindowLabel(site: SiteProfile): string {
  if (site.serviceStartMinute === 0 && site.serviceEndMinute === 1440) return 'Open all day'
  return `${minutesToTime(site.serviceStartMinute)} \u2013 ${minutesToTime(site.serviceEndMinute)}`
}

function accessContactLine(site: SiteProfile): string {
  const { accessContactName: name, accessContactPhone: phone } = site
  if (name && phone) return `${name} \u00b7 ${phone}`
  return name || phone || NOT_SET
}

export function SiteViewPanel({ site, open, onClose }: SiteViewPanelProps) {
  if (!site) return null
  const { label, tone } = siteStatusLabel(site.status)

  return (
    <SidePanel
      open={open}
      onClose={onClose}
      eyebrow={`${site.tenantId} \u00b7 ${site.siteCode}`}
      title={site.name}
      maxWidth="xl"
    >
      <div className="flex flex-col gap-6">
        <section className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold text-text">Identity</h3>
          <dl className="divide-y divide-border">
            <Row label="Tenant ID" value={site.tenantId} />
            <Row label="Site ID" value={site.siteCode} />
            <Row label="Name" value={site.name} />
            <Row label="Type" value={site.siteType || NOT_SET} />
          </dl>
        </section>

        <section className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold text-text">Location</h3>
          <dl className="divide-y divide-border">
            <Row label="Address" value={site.address || NOT_SET} />
            <Row label="Region" value={site.region || NOT_SET} />
            <Row label="State" value={site.state} />
            <Row
              label="Coordinates"
              value={
                site.latitude != null && site.longitude != null
                  ? `${site.latitude}, ${site.longitude}`
                  : NOT_SET
              }
            />
          </dl>
        </section>

        <section className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold text-text">Status &amp; commissioning</h3>
          <dl className="divide-y divide-border">
            <Row label="Status" value={<StatusBadge label={label} tone={tone} />} />
            <Row label="Commissioning date" value={site.commissioningDate || NOT_SET} />
          </dl>
        </section>

        <section className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold text-text">Power &amp; fuel</h3>
          <dl className="divide-y divide-border">
            <Row
              label="Power sources"
              value={site.powerSources.map((s) => POWER_SOURCE_LABELS[s]).join(', ') || NOT_SET}
            />
            <Row label="Generator capacity" value={site.generatorCapacity || NOT_SET} />
            <Row
              label="Litres per running hour"
              value={site.consumptionLPH != null ? String(site.consumptionLPH) : NOT_SET}
            />
            <Row
              label="Tank capacity (litres)"
              value={site.tankCapacityLitres != null ? String(site.tankCapacityLitres) : NOT_SET}
            />
          </dl>
        </section>

        <section className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold text-text">Reporting rules</h3>
          <dl className="divide-y divide-border">
            <Row label="Service window" value={serviceWindowLabel(site)} />
            <Row label="Freshness (hours)" value={String(site.freshnessHours)} />
            <Row
              label="Unreported time reads as"
              value={site.unreportedTime === 'unknown' ? 'Unknown' : 'Available'}
            />
          </dl>
        </section>

        <section className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold text-text">Contacts &amp; team</h3>
          <dl className="divide-y divide-border">
            <Row label="Responsible team" value={site.responsibleTeam || NOT_SET} />
            <Row label="Operations supervisor" value={site.supervisorName || NOT_SET} />
            <Row label="Access contact" value={accessContactLine(site)} />
          </dl>
        </section>

        <section className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold text-text">Record</h3>
          <dl className="divide-y divide-border">
            <Row label="Created" value={formatDateTimeWAT(site.createdAt)} />
            <Row label="Last updated" value={formatDateTimeWAT(site.updatedAt)} />
          </dl>
        </section>
      </div>
    </SidePanel>
  )
}
