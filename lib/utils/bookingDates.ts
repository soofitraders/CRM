/**
 * Date-only bookings.
 *
 * Staff pick only a start DATE and an end DATE (no times). Both dates count as rental days:
 * 1 Dec to 3 Dec = 3 days, and the same date for both = 1 day.
 *
 * To keep ONE pricing rule for old bookings (which have times) and new ones, a date-only booking
 * is stored with fixed times:
 *   start = the start date at 12:00 UTC
 *   end   = the end date   at 18:00 UTC
 * The existing price calculation (hours / 24, rounded up, minimum 1) then gives exactly the
 * number of calendar days from the first date to the last date, inclusive:
 *   1 Dec 12:00 -> 3 Dec 18:00 = 54 hours = 3 days;   1 Dec 12:00 -> 1 Dec 18:00 = 6 hours = 1 day.
 * The times sit in the middle of the day on purpose, so the DATE stays the same for a viewer
 * anywhere between UTC-12 and UTC+5 (e.g. the UAE, UTC+4), and "starts today" is never read as
 * "in the past" by a server running in UTC.
 *
 * Old bookings are not touched: they keep their real times and their price.
 */

export const DATE_ONLY_START_TIME = 'T12:00:00.000Z'
export const DATE_ONLY_END_TIME = 'T18:00:00.000Z'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** "2026-12-01" -> "2026-12-01T12:00:00.000Z" (empty / invalid input is returned unchanged) */
export function dateOnlyStartISO(day: string): string {
  return DATE_RE.test(day) ? day + DATE_ONLY_START_TIME : day
}

/** "2026-12-03" -> "2026-12-03T18:00:00.000Z" (empty / invalid input is returned unchanged) */
export function dateOnlyEndISO(day: string): string {
  return DATE_RE.test(day) ? day + DATE_ONLY_END_TIME : day
}

/** "2026-12-01T12:00:00.000Z" -> "2026-12-01" (the value an <input type="date"> shows) */
export function toDateInputValue(d: Date | string): string {
  const date = new Date(d)
  if (isNaN(date.getTime())) return ''
  return date.toISOString().slice(0, 10)
}

/** True when the dates were saved by the date-only form (see the fixed times above) */
export function isDateOnlyBooking(start?: Date | string | null, end?: Date | string | null): boolean {
  if (!start) return false
  const s = new Date(start)
  if (isNaN(s.getTime()) || s.toISOString().slice(10) !== DATE_ONLY_START_TIME) return false
  if (!end) return true
  const e = new Date(end)
  return !isNaN(e.getTime()) && e.toISOString().slice(10) === DATE_ONLY_END_TIME
}
