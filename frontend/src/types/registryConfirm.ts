// Confirming a pending confirmation as DOWN (POST /registry/events/:id/confirm).
// The time is not sent: it is the moment the pending entry was made.

export interface ConfirmRegistryEventInput {
  /** The pending_confirmation entry (the board row's confirmEntryId). */
  entryId: string
  reasonCode: string
  note?: string
  generatorRunning?: boolean
  /** One uuid per form open, so a double tap never records twice. */
  clientKey: string
}

export interface ConfirmRegistryEventResult {
  /** The incident the confirmation opened. */
  incident?: { id: string; label: string }
  /** The same client_key had already been recorded. */
  repeated: boolean
}
