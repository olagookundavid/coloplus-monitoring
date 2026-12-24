// Turns a browser's User-Agent text (the label of a remembered device) into
// something a person recognises, such as "Chrome on macOS". Order matters:
// most browsers also claim to be Safari, and Edge and Opera also claim to be
// Chrome, so the more specific names are tested first.
const BROWSERS: Array<[RegExp, string]> = [
  [/EdgA?\/|EdgiOS\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\/|Chromium\//, 'Chrome'],
  [/Version\/[\d.]+.*Safari\//, 'Safari'],
]

const SYSTEMS: Array<[RegExp, string]> = [
  [/iPad/, 'iPad'],
  [/iPhone|iPod/, 'iPhone'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/CrOS/, 'ChromeOS'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/Linux/, 'Linux'],
]

function firstMatch(text: string, table: Array<[RegExp, string]>): string | undefined {
  return table.find(([pattern]) => pattern.test(text))?.[1]
}

export function describeUserAgent(userAgent: string): string {
  const text = userAgent.trim()
  if (!text) return 'Unknown browser'
  const browser = firstMatch(text, BROWSERS)
  const system = firstMatch(text, SYSTEMS)
  if (browser && system) return `${browser} on ${system}`
  if (browser) return browser
  if (system) return `A browser on ${system}`
  return text.length > 40 ? `${text.slice(0, 40)}…` : text
}

// Whether the device is a phone or tablet, to pick its icon.
export function isMobileUserAgent(userAgent: string): boolean {
  return /iPhone|iPad|iPod|Android|Mobile/.test(userAgent)
}
