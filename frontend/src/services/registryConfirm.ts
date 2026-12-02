import { getApi } from './api'
import { mapAxiosError } from './auth'
import type { ConfirmRegistryEventInput, ConfirmRegistryEventResult } from '../types'

interface ConfirmResponseDTO {
  incident?: { id: string; label: string } | null
  repeated?: boolean
}

export async function confirmRegistryEvent(
  input: ConfirmRegistryEventInput
): Promise<ConfirmRegistryEventResult> {
  try {
    const { data } = await getApi().post<ConfirmResponseDTO>(
      `/registry/events/${input.entryId}/confirm`,
      {
        reason_code: input.reasonCode,
        note: input.note,
        generator_running: input.generatorRunning,
        client_key: input.clientKey,
      }
    )
    return {
      incident: data.incident ? { id: data.incident.id, label: data.incident.label } : undefined,
      repeated: data.repeated ?? false,
    }
  } catch (error) {
    throw mapAxiosError(error, 'Could not confirm this as DOWN.')
  }
}
