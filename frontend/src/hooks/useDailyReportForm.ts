import { useState } from 'react'

import { useCreateDailyReportMutation } from './useCreateDailyReportMutation'
import { useDraftReportFromRegistryMutation } from './useDraftReportFromRegistryMutation'
import { useReportDetail } from './useReportDetail'
import { useSaveDailyReportMutation } from './useSaveDailyReportMutation'
import { useSubmitDailyReportMutation } from './useSubmitDailyReportMutation'
import type { DailyReportPanelMode } from '../components/dashboard'
import { AuthApiError } from '../services'
import type { DailyReportFormInput } from '../services'
import type { PowerStatus, SiteReportRow } from '../types'
import { toast } from '../utils'

export interface UseDailyReportFormArgs {
  site: SiteReportRow
  /** The reporting date, yyyy-mm-dd. */
  reportDate: string
  /** Present for Continue/Fix/View; absent for a fresh Report. */
  reportId?: string
  mode: DailyReportPanelMode
  /** Called after a successful save or submit -- e.g. to close a panel. */
  onSuccess?: () => void
}

// The backend doesn't persist the reporter's toggle as its own field -- it's
// derived from which interval state the day-level report actually built.
// Exported so useRequestReportCorrectionMutation can reuse it rather than
// re-deriving the same logic.
export function derivePowerStatus(intervals?: { state: PowerStatus }[]): PowerStatus | null {
  if (!intervals || intervals.length === 0) return null
  return intervals.some((iv) => iv.state === 'outage') ? 'outage' : 'served'
}

// Shared by DailyReportPanel (a SidePanel) and the Daily report page's inline
// pane -- both need the same status-derived toggle, validation and
// save/submit mutations, just different chrome around them.
export function useDailyReportForm({
  site,
  reportDate,
  reportId,
  mode,
  onSuccess,
}: UseDailyReportFormArgs) {
  const detailQuery = useReportDetail(reportId)
  const report = detailQuery.data?.report

  const [powerStatus, setPowerStatus] = useState<PowerStatus | null>(null)
  const [generatorHours, setGeneratorHours] = useState('')
  const [outageReason, setOutageReason] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState<'draft' | 'submit' | null>(null)
  const [lateReason, setLateReason] = useState('')
  const [needsLateReason, setNeedsLateReason] = useState(false)

  // Initialises the form from the loaded report (edit/view) or blank
  // (create) the first time its data is available. Adjusting state during
  // render (not a useEffect) is this project's pattern for it -- SidePanel's
  // own open/close state does the same.
  const [initialized, setInitialized] = useState(false)
  if (!initialized && (reportId === undefined || report !== undefined)) {
    setInitialized(true)
    setPowerStatus(derivePowerStatus(report?.intervals))
    setGeneratorHours(report?.generatorHours != null ? String(report.generatorHours) : '')
    setOutageReason(report?.outageReason ?? '')
    setNotes(report?.notes ?? '')
    setLateReason(report?.lateReason ?? '')
    setNeedsLateReason(Boolean(report?.lateReason))
  }

  const createMutation = useCreateDailyReportMutation()
  const draftFromRegistryMutation = useDraftReportFromRegistryMutation()
  // Set when the API refuses hand entry for a day that comes from the registry.
  const [registryRefusal, setRegistryRefusal] = useState<string | null>(null)
  const saveMutation = useSaveDailyReportMutation()
  const submitMutation = useSubmitDailyReportMutation()

  const readOnly = mode === 'view'
  // A report the registry drafted: periods and generator hours come from the
  // registry and cannot be typed; the person adds the outage reason and notes.
  const isRegistry = report?.source === 'registry'
  const hasOutage = isRegistry && derivePowerStatus(report?.intervals) === 'outage'

  function buildInput(): DailyReportFormInput | null {
    if (isRegistry) {
      const reason = outageReason.trim()
      if (hasOutage && reason === '') {
        setError('Say why the site was unavailable.')
        return null
      }
      if (reason.length > 1000) {
        setError('The reason for the outage is too long (1000 characters max).')
        return null
      }
      setError(null)
      return {
        powerStatus: powerStatus ?? 'served',
        generatorHours: report?.generatorHours ?? null,
        outageReason: hasOutage ? reason : '',
        notes,
        fromRegistry: true,
      }
    }
    if (!powerStatus) {
      setError('Choose whether the site had power all day or had an outage.')
      return null
    }
    const trimmed = generatorHours.trim()
    const hours = trimmed === '' ? null : Number(trimmed)
    if (hours !== null && Number.isNaN(hours)) {
      setError('Generator runtime hours must be a number.')
      return null
    }
    if (hours !== null && (hours < 0 || hours > 24)) {
      setError('Generator runtime hours must be between 0 and 24.')
      return null
    }
    if (powerStatus === 'outage' && hours === null) {
      setError('Enter the generator runtime hours for a day with an outage.')
      return null
    }
    const trimmedOutageReason = outageReason.trim()
    if (powerStatus === 'outage' && trimmedOutageReason === '') {
      setError('Say why the site was unavailable.')
      return null
    }
    if (trimmedOutageReason.length > 1000) {
      setError('The reason for the outage is too long (1000 characters max).')
      return null
    }
    setError(null)
    return {
      powerStatus,
      generatorHours: hours,
      outageReason: powerStatus === 'outage' ? trimmedOutageReason : '',
      notes,
    }
  }

  async function ensureReport(
    input: DailyReportFormInput
  ): Promise<{ id: string; rowVersion: number }> {
    if (report) {
      const saved = await saveMutation.mutateAsync({
        id: report.id,
        rowVersion: report.rowVersion,
        input,
      })
      return { id: saved.id, rowVersion: saved.rowVersion }
    }
    const created = await createMutation.mutateAsync({ siteId: site.siteId, reportDate, input })
    return { id: created.id, rowVersion: created.rowVersion }
  }

  // The API refuses hand entry for a day on or after the site's registry start
  // date (409). Say so in its own words and offer to fill the day from the
  // registry instead.
  function refusedAsRegistryDay(err: unknown): boolean {
    if (err instanceof AuthApiError && err.status === 409 && /uptime registry/i.test(err.message)) {
      setRegistryRefusal(err.message)
      return true
    }
    return false
  }

  async function fillFromRegistry() {
    try {
      const { created } = await draftFromRegistryMutation.mutateAsync({
        siteId: site.siteId,
        date: reportDate,
      })
      setRegistryRefusal(null)
      toast.success(
        created
          ? 'Draft filled from the registry. Check it and submit.'
          : 'This day already has a report.'
      )
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not fill this report from the registry.'
      )
    }
  }

  async function handleSaveDraft() {
    const input = buildInput()
    if (!input) return
    setSubmitting('draft')
    try {
      await ensureReport(input)
      toast.success('Draft saved.')
      onSuccess?.()
    } catch (err) {
      if (refusedAsRegistryDay(err)) return
      toast.error(err instanceof Error ? err.message : 'Could not save this report.')
    } finally {
      setSubmitting(null)
    }
  }

  async function handleSubmit() {
    const input = buildInput()
    if (!input) return
    const trimmedLateReason = lateReason.trim()
    if (needsLateReason && trimmedLateReason === '') {
      setError('Say why this report was not submitted sooner.')
      return
    }
    setSubmitting('submit')
    try {
      const { id } = await ensureReport(input)
      await submitMutation.mutateAsync({
        id,
        lateReason: needsLateReason ? trimmedLateReason : undefined,
      })
      toast.success('Report submitted.')
      onSuccess?.()
    } catch (err) {
      // No structured error code for this condition -- the backend answers
      // 400 with this literal sentence (reports.go Submit()). A late report
      // only needs the reason once; everything else about it is unchanged.
      if (
        err instanceof AuthApiError &&
        err.status === 400 &&
        err.message.includes('this report is late')
      ) {
        setNeedsLateReason(true)
        return
      }
      if (refusedAsRegistryDay(err)) return
      toast.error(err instanceof Error ? err.message : 'Could not submit this report.')
    } finally {
      setSubmitting(null)
    }
  }

  return {
    detailQuery,
    report,
    powerStatus,
    setPowerStatus,
    generatorHours,
    setGeneratorHours,
    outageReason,
    setOutageReason,
    notes,
    setNotes,
    error,
    submitting,
    readOnly,
    needsLateReason,
    lateReason,
    setLateReason,
    handleSaveDraft,
    handleSubmit,
    isRegistry,
    hasOutage,
    registryRefusal,
    fillFromRegistry,
    filling: draftFromRegistryMutation.isPending,
  }
}
