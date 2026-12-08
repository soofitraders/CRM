import { format } from 'date-fns'

/**
 * Turns the saved filters of an export (raw data such as
 * {"dateFrom":"2025-01-01","dateTo":"2026-12-31","branchId":null}) into plain words
 * for the Export Logs screen: empty values are left out, dates are readable,
 * and "No filters" is shown when nothing was filtered.
 */

const OBJECT_ID = /^[0-9a-f]{24}$/i

const LABELS: Record<string, string> = {
  groupBy: 'Grouped by',
  periodType: 'Period',
  compareWith: 'Compared with',
  view: 'View',
  method: 'Method',
  status: 'Status',
  search: 'Search',
}

// Filters that point at one record by id (the id itself means nothing to a reader)
const RECORD_FILTERS: Record<string, string> = {
  categoryId: 'Category',
  vehicleId: 'Vehicle',
  investorId: 'Investor',
  partnerId: 'Partner',
  customerId: 'Customer',
  branchId: 'Branch',
}

const isEmpty = (v: unknown) =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)

function day(v: unknown): string {
  const d = new Date(String(v))
  return isNaN(d.getTime()) ? String(v) : format(d, 'dd MMM yyyy')
}

function humanize(key: string): string {
  const spaced = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function plainValue(v: unknown): string {
  if (Array.isArray(v)) return v.map(plainValue).join(', ')
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  const s = String(v)
  return /^[A-Z0-9_]+$/.test(s) ? humanize(s) : s
}

/** A list of short phrases, e.g. ["Dates: 01 Jan 2025 to 31 Dec 2026", "Vehicle: selected"] */
export function describeExportFilters(filters: unknown): string[] {
  if (!filters || typeof filters !== 'object' || Array.isArray(filters)) return []
  const f = filters as Record<string, unknown>
  const out: string[] = []

  // Dates first, as one phrase
  const from = f.dateFrom
  const to = f.dateTo
  if (!isEmpty(from) && !isEmpty(to)) out.push(`Dates: ${day(from)} to ${day(to)}`)
  else if (!isEmpty(from)) out.push(`From ${day(from)}`)
  else if (!isEmpty(to)) out.push(`Until ${day(to)}`)
  if (!isEmpty(f.dateAsOf)) out.push(`As of ${day(f.dateAsOf)}`)

  for (const [key, value] of Object.entries(f)) {
    if (['dateFrom', 'dateTo', 'dateAsOf'].includes(key) || isEmpty(value)) continue
    if (key === 'isActive') {
      out.push(value === true || value === 'true' ? 'Active only' : 'Inactive only')
    } else if (RECORD_FILTERS[key]) {
      const label = RECORD_FILTERS[key]
      const text = typeof value === 'string' && !OBJECT_ID.test(value) ? value : 'selected'
      out.push(`${label}: ${text}`)
    } else {
      out.push(`${LABELS[key] || humanize(key)}: ${plainValue(value)}`)
    }
  }
  return out
}

/** One line for the table cell, or "No filters" */
export function exportFiltersText(filters: unknown): string {
  const parts = describeExportFilters(filters)
  return parts.length ? parts.join(' · ') : 'No filters'
}
