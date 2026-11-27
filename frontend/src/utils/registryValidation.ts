// Plain checks for the registry forms. The backend validates again; these only
// save a round trip and say what is wrong in words.

export interface SiteOperationsFormValues {
  consumptionLph: string
  tankCapacityLitres: string
  fuelThresholdLitres: string
  voltageMin: string
  voltageMax: string
  registryStartedOn: string
}

export function parseOptionalNumber(text: string): number | null {
  const trimmed = text.trim()
  if (trimmed === '') return null
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : Number.NaN
}

export function siteOperationsErrors(
  values: SiteOperationsFormValues
): Partial<Record<keyof SiteOperationsFormValues, string>> {
  const errors: Partial<Record<keyof SiteOperationsFormValues, string>> = {}
  const positive: [keyof SiteOperationsFormValues, string][] = [
    ['consumptionLph', 'Litres per hour'],
    ['tankCapacityLitres', 'Tank size'],
    ['fuelThresholdLitres', 'Low-fuel threshold'],
  ]
  for (const [field, label] of positive) {
    const value = parseOptionalNumber(values[field])
    if (value !== null && (Number.isNaN(value) || value <= 0)) {
      errors[field] = `${label} must be a number above zero, or left empty.`
    }
  }
  const min = parseOptionalNumber(values.voltageMin)
  const max = parseOptionalNumber(values.voltageMax)
  if (min !== null && (Number.isNaN(min) || min <= 0))
    errors.voltageMin = 'Enter volts above zero, or leave empty.'
  if (max !== null && (Number.isNaN(max) || max <= 0))
    errors.voltageMax = 'Enter volts above zero, or leave empty.'
  if (!errors.voltageMin && !errors.voltageMax) {
    if ((min === null) !== (max === null)) {
      errors.voltageMax = 'Set both the lowest and the highest voltage, or neither.'
    } else if (min !== null && max !== null && max < min) {
      errors.voltageMax = 'The highest voltage cannot be below the lowest.'
    }
  }
  const threshold = parseOptionalNumber(values.fuelThresholdLitres)
  const tank = parseOptionalNumber(values.tankCapacityLitres)
  if (!errors.fuelThresholdLitres && threshold !== null && tank !== null && threshold > tank) {
    errors.fuelThresholdLitres = 'The threshold cannot be more than the tank holds.'
  }
  return errors
}
