import { getApi } from './api'
import { mapAxiosError } from './auth'
import type { ChangePowerModeInput, ChangePowerModeResult } from '../types'

interface PowerModeResponseDTO {
  pending?: boolean
  repeated?: boolean
  mode?: { code: string; label: string } | null
}

// POST /sites/:id/registry/power-mode: one request in place of a generator
// entry and a grid entry. The server writes the tracks that differ, at one time.
export async function changePowerMode(input: ChangePowerModeInput): Promise<ChangePowerModeResult> {
  try {
    const { data } = await getApi().post<PowerModeResponseDTO>(
      `/sites/${input.siteId}/registry/power-mode`,
      {
        mode: input.mode,
        occurred_at: input.occurredAt,
        note: input.note,
        client_key: input.clientKey,
      }
    )
    return {
      pending: data.pending ?? false,
      repeated: data.repeated ?? false,
      mode: data.mode ?? null,
    }
  } catch (error) {
    throw mapAxiosError(error, 'Could not change the power mode.')
  }
}
