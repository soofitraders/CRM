/**
 * Parses a date typed as text, and refuses dates that do not exist.
 *
 * JavaScript's own Date quietly moves impossible days forward ("2026-02-30" becomes 2 March,
 * "2026-04-31" becomes 1 May). For accounting that is a wrong date saved without a warning,
 * so a YYYY-MM-DD date must round-trip to the same year, month and day.
 * Returns null when the text is not a real date.
 */
export function parseStrictDate(value: unknown): Date | null {
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text) return null
  const date = new Date(text)
  if (isNaN(date.getTime())) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(text)
  if (m) {
    const y = Number(m[1]), mo = Number(m[2]), da = Number(m[3])
    const check = new Date(Date.UTC(y, mo - 1, da))
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== da) return null
  }
  return date
}
