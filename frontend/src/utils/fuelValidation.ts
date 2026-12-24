import Joi from 'joi'

import type { FuelEntryKind } from '../types'
import { parseOptionalNumber } from './registryValidation'

export interface RecordFuelFormValues {
  kind: FuelEntryKind
  litres: string
  occurredAt: string
  note: string
}

export const recordFuelSchema = Joi.object<RecordFuelFormValues>({
  kind: Joi.string().valid('delivery', 'reading').required().messages({
    'string.empty': 'Select delivery or reading.',
    'any.only': 'Select delivery or reading.',
  }),
  // A delivery adds something; a tank reading may be any level from 0, an
  // empty tank included (DECISIONS 100). The server checks it against the tank.
  litres: Joi.when('kind', {
    is: 'reading',
    then: Joi.number().min(0).required().messages({
      'number.base': 'Enter the litres.',
      'number.min': 'A reading cannot be below 0.',
      'any.required': 'Enter the litres.',
    }),
    otherwise: Joi.number().greater(0).required().messages({
      'number.base': 'Enter the litres.',
      'number.greater': 'Litres must be more than 0.',
      'any.required': 'Enter the litres.',
    }),
  }),
  occurredAt: Joi.date().iso().max('now').required().messages({
    'date.base': 'Enter when this happened.',
    'date.max': "This can't be in the future.",
    'any.required': 'Enter when this happened.',
  }),
  note: Joi.string().trim().allow(''),
})

export const VOID_REASON_MIN_LENGTH = 5

export function voidReasonError(reason: string): string | undefined {
  if (reason.trim().length < VOID_REASON_MIN_LENGTH) {
    return `Say why this entry is being voided (at least ${VOID_REASON_MIN_LENGTH} characters).`
  }
  return undefined
}

export interface FuelSettingsFormValues {
  consumptionLph: string
  tankCapacityLitres: string
  fuelThresholdLitres: string
}

// The same limits the server checks (PUT /sites/:id/fuel-settings); it checks
// again and its message is shown when it disagrees. An empty box clears the value.
export function fuelSettingsErrors(
  values: FuelSettingsFormValues
): Partial<Record<keyof FuelSettingsFormValues, string>> {
  const errors: Partial<Record<keyof FuelSettingsFormValues, string>> = {}
  const rate = parseOptionalNumber(values.consumptionLph)
  const tank = parseOptionalNumber(values.tankCapacityLitres)
  const threshold = parseOptionalNumber(values.fuelThresholdLitres)
  if (rate !== null && (Number.isNaN(rate) || rate <= 0 || rate > 1000)) {
    errors.consumptionLph = 'Litres per hour must be more than 0 and at most 1,000, or left empty.'
  }
  if (tank !== null && (Number.isNaN(tank) || tank <= 0 || tank > 1_000_000)) {
    errors.tankCapacityLitres =
      'Tank size must be more than 0 and at most 1,000,000, or left empty.'
  }
  if (threshold !== null && (Number.isNaN(threshold) || threshold < 0 || threshold > 1_000_000)) {
    errors.fuelThresholdLitres = 'The threshold must be 0 or more, or left empty.'
  } else if (threshold !== null && tank !== null && !Number.isNaN(tank) && threshold > tank) {
    errors.fuelThresholdLitres = 'The threshold cannot be more than the tank holds.'
  }
  return errors
}
