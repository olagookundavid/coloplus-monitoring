import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ScaleIcon } from '@heroicons/react/24/outline'

import { ROUTES } from '../../constants'
import { useAdminSites, useDisputes, useRaiseDisputeMutation } from '../../hooks'
import type { DisputeCategory, RequestTarget } from '../../types'
import { disputeForDay, disputeForOutage, shiftDate, toast, watToday } from '../../utils'
import {
  AlertBanner,
  Button,
  ConfirmDialog,
  ConfirmSummary,
  Field,
  Input,
  Select,
  SidePanel,
  Textarea,
} from '../ui'
import { RequestTargetSummary } from './RequestTargetSummary'

export interface RaiseDisputeModalProps {
  open: boolean
  onClose: () => void
  /** Pre-selects the site when opened from that site's own detail panel. */
  initialSiteId?: string
  /**
   * What the dispute is about, picked from the registry: one day or one
   * outage. The site, the days and the outage are then fixed, not asked for.
   */
  target?: RequestTarget
}

const ALL_CATEGORIES: { value: DisputeCategory; label: string }[] = [
  { value: 'incorrect_outage', label: 'Outage shown that did not happen' },
  { value: 'missing_outage', label: 'An outage is missing' },
  { value: 'incorrect_served', label: 'Served time looks wrong' },
  { value: 'wrong_duration', label: 'Duration looks wrong' },
  { value: 'wrong_metric', label: 'A calculated figure looks wrong' },
  { value: 'missing_report', label: 'A report is missing' },
  { value: 'other', label: 'Other' },
]

// An outage can be wrong in whether it happened or how long it lasted. A day
// with an approved report can be wrong in any figure. A day with no approved
// report has one thing to say: the report is missing.
const OUTAGE_CATEGORIES: DisputeCategory[] = ['incorrect_outage', 'wrong_duration', 'other']
const DAY_CATEGORIES: DisputeCategory[] = [
  'incorrect_outage',
  'missing_outage',
  'wrong_duration',
  'wrong_metric',
  'other',
]

function categoriesFor(target?: RequestTarget) {
  const allowed = target?.outage
    ? OUTAGE_CATEGORIES
    : target?.date
      ? target.reportId
        ? DAY_CATEGORIES
        : (['missing_report'] as DisputeCategory[])
      : null
  return allowed ? ALL_CATEGORIES.filter((c) => allowed.includes(c.value)) : ALL_CATEGORIES
}

interface FormValues {
  siteId: string
  category: DisputeCategory
  title: string
  description: string
  periodFrom: string
  periodTo: string
}

function initialValues(target: RequestTarget | undefined, initialSiteId?: string): FormValues {
  const categories = categoriesFor(target)
  const values: FormValues = {
    siteId: target?.siteId ?? initialSiteId ?? '',
    category: categories[0]?.value ?? 'incorrect_outage',
    title: '',
    description: '',
    periodFrom: '',
    periodTo: '',
  }
  if (target?.outage) values.title = `Outage ${target.outage.ref} at ${target.siteName}`
  else if (target?.date) {
    values.title = target.reportId
      ? `${target.date} at ${target.siteName}`
      : `No report for ${target.date} at ${target.siteName}`
  }
  return values
}

export function RaiseDisputeModal({
  open,
  onClose,
  initialSiteId,
  target,
}: RaiseDisputeModalProps) {
  const navigate = useNavigate()
  const [values, setValues] = useState<FormValues>(() => initialValues(target, initialSiteId))
  const [submitted, setSubmitted] = useState(false)
  // Raising a dispute is a key write: it asks first (frontend/CLAUDE.md §2).
  const [confirming, setConfirming] = useState(false)

  const sitesQuery = useAdminSites()
  const mutation = useRaiseDisputeMutation()

  // A dispute that already covers this outage or day: say so and link to it,
  // rather than letting the customer fill the form in to be told no.
  const siteForLookup = target?.siteId ?? values.siteId
  const openDisputes = useDisputes(
    { siteId: siteForLookup || undefined, openOnly: true },
    { enabled: open && Boolean(target) && Boolean(siteForLookup) }
  )
  const existing = target
    ? target.outage
      ? disputeForOutage(openDisputes.data ?? [], target.outage.incidentId)
      : target.date
        ? disputeForDay(openDisputes.data ?? [], target.date)
        : undefined
    : undefined

  // Same re-prefill-on-open pattern as CreateTicketModal.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setValues(initialValues(target, initialSiteId))
  }

  function handleChange<K extends keyof FormValues>(field: K, value: FormValues[K]) {
    setValues((current) => ({ ...current, [field]: value }))
  }

  function handleClose() {
    onClose()
    setSubmitted(false)
  }

  const categories = categoriesFor(target)
  const canSubmit = Boolean(values.siteId && values.title.trim() && values.description.trim())
  // Today cannot be disputed until it is over.
  const yesterday = shiftDate(watToday(), -1)

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
    if (!canSubmit || existing) return
    setConfirming(true)
  }

  async function raise() {
    try {
      const created = await mutation.mutateAsync({
        siteId: values.siteId,
        category: values.category,
        title: values.title.trim(),
        description: values.description.trim(),
        reportId: target?.date ? target.reportId : undefined,
        aboutIncidentId: target?.outage?.incidentId,
        periodFrom: target?.date ?? (values.periodFrom || undefined),
        periodTo: target?.date ?? (values.periodTo || undefined),
      })
      toast.success('Dispute raised. Coloplus will review it.')
      setConfirming(false)
      handleClose()
      // Land on the request, so its status and the next step are in front of them.
      navigate(`${ROUTES.CUSTOMER_DISPUTES}?dispute=${created.id}`)
    } catch (err) {
      setConfirming(false)
      toast.error(err instanceof Error ? err.message : 'Could not raise this dispute.')
    }
  }

  const siteName =
    target?.siteName ??
    sitesQuery.data?.find((site) => site.id === values.siteId)?.name ??
    'the site'

  return (
    <>
      <SidePanel
        open={open}
        onClose={handleClose}
        eyebrow={target ? 'Dispute from the Uptime Registry' : 'Dispute a published figure'}
        title={
          target?.outage
            ? 'Dispute this outage'
            : target?.date
              ? 'Dispute this day'
              : 'Raise a dispute'
        }
        subtitle="Only Coloplus can correct the record. You will see every step and can add evidence."
        footer={
          <>
            <Button variant="outline" onClick={handleClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="raise-dispute-form"
              icon={ScaleIcon}
              loading={mutation.isPending}
              disabled={(submitted && !canSubmit) || Boolean(existing)}
            >
              Raise dispute
            </Button>
          </>
        }
      >
        <form
          id="raise-dispute-form"
          noValidate
          onSubmit={handleSubmit}
          className="flex flex-col gap-4"
        >
          {existing && (
            <AlertBanner
              tone="warning"
              title={`${existing.ref} already covers this`}
              description={
                <>
                  An open dispute is already about this {target?.outage ? 'outage' : 'day'}. Add to
                  it instead of raising another.{' '}
                  <Link
                    to={`${ROUTES.CUSTOMER_DISPUTES}?dispute=${existing.id}`}
                    onClick={handleClose}
                    className="font-medium underline"
                  >
                    Open it
                  </Link>
                </>
              }
            />
          )}

          {target ? (
            <RequestTargetSummary target={target} />
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label="Site"
                htmlFor="dispute-site"
                error={submitted && !values.siteId ? 'Select a site.' : undefined}
              >
                <Select
                  id="dispute-site"
                  value={values.siteId}
                  invalid={submitted && !values.siteId}
                  onChange={(event) => handleChange('siteId', event.target.value)}
                >
                  <option value="">Select a site</option>
                  {(sitesQuery.data ?? []).map((site) => (
                    <option key={site.id} value={site.id}>
                      {site.name} ({site.customerSiteCode})
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          )}

          <Field
            label="What is wrong?"
            htmlFor="dispute-category"
            hint={
              target?.date && !target.reportId && !target.outage
                ? 'No approved report exists for this day yet.'
                : undefined
            }
          >
            <Select
              id="dispute-category"
              value={values.category}
              disabled={categories.length === 1}
              onChange={(event) => handleChange('category', event.target.value as DisputeCategory)}
            >
              {categories.map((category) => (
                <option key={category.value} value={category.value}>
                  {category.label}
                </option>
              ))}
            </Select>
          </Field>

          <Field
            label="Title"
            htmlFor="dispute-title"
            error={
              submitted && !values.title.trim() ? 'Give the dispute a short title.' : undefined
            }
          >
            <Input
              id="dispute-title"
              placeholder="e.g. Outage shown on a day power was on"
              value={values.title}
              invalid={submitted && !values.title.trim()}
              onChange={(event) => handleChange('title', event.target.value)}
            />
          </Field>

          {!target && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label="Period from (optional)"
                htmlFor="dispute-from"
                hint="Finished days only. Today can be disputed from tomorrow."
              >
                <Input
                  id="dispute-from"
                  type="date"
                  max={yesterday}
                  value={values.periodFrom}
                  onChange={(event) => handleChange('periodFrom', event.target.value)}
                />
              </Field>
              <Field label="Period to (optional)" htmlFor="dispute-to">
                <Input
                  id="dispute-to"
                  type="date"
                  max={yesterday}
                  value={values.periodTo}
                  onChange={(event) => handleChange('periodTo', event.target.value)}
                />
              </Field>
            </div>
          )}

          <Field
            label="What looks wrong?"
            htmlFor="dispute-description"
            error={
              submitted && !values.description.trim() ? 'Describe what looks wrong.' : undefined
            }
          >
            <Textarea
              id="dispute-description"
              placeholder="Tell us what you observed and why it doesn't match the record."
              value={values.description}
              invalid={submitted && !values.description.trim()}
              onChange={(event) => handleChange('description', event.target.value)}
            />
          </Field>
        </form>
      </SidePanel>
      <ConfirmDialog
        open={confirming}
        title="Raise this dispute?"
        description="Coloplus is told straight away and will review it. You can add evidence and comments, or withdraw it, from the Requests page."
        body={
          <ConfirmSummary
            title={values.title.trim() || 'Dispute'}
            meta={siteName}
            rows={[
              {
                label: 'About',
                value: target?.outage
                  ? `Outage ${target.outage.ref}`
                  : target?.date
                    ? target.date
                    : values.periodFrom
                      ? `${values.periodFrom} to ${values.periodTo || values.periodFrom}`
                      : 'The site',
              },
            ]}
          />
        }
        confirmLabel="Raise dispute"
        tone="info"
        icon={ScaleIcon}
        pending={mutation.isPending}
        onConfirm={raise}
        onCancel={() => setConfirming(false)}
      />
    </>
  )
}
