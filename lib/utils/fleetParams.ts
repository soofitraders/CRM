import { startOfDay, endOfDay } from 'date-fns'
import { isObjectIdString } from '@/lib/utils/objectId'
import type { FleetParams } from '@/lib/services/fleetProfitability'

/** A yyyy-MM-dd text must be a REAL day (30 Feb is refused, not turned into 1 Mar). Other formats: any valid date. */
export function parseDay(text: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (m) {
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
    const check = new Date(y, mo - 1, d)
    if (check.getFullYear() !== y || check.getMonth() !== mo - 1 || check.getDate() !== d) return null
    return check
  }
  const any = new Date(text)
  return isNaN(any.getTime()) ? null : any
}

/** Reads the filters shared by every fleet-profitability screen/export. Bad input -> a clear message. */
export function parseFleetParams(sp: URLSearchParams): { params: FleetParams } | { error: string } {
  const params: FleetParams = {}
  const dateFrom = sp.get('dateFrom')
  const dateTo = sp.get('dateTo')
  if (dateFrom) {
    const d = parseDay(dateFrom)
    if (!d) return { error: 'Invalid dateFrom' }
    params.dateFrom = startOfDay(d)
  }
  if (dateTo) {
    const d = parseDay(dateTo)
    if (!d) return { error: 'Invalid dateTo' }
    params.dateTo = endOfDay(d)
  }
  if (params.dateFrom && params.dateTo && params.dateFrom > params.dateTo) return { error: 'dateFrom must be before dateTo' }
  const vehicleId = sp.get('vehicleId')
  if (vehicleId) {
    if (!isObjectIdString(vehicleId)) return { error: 'Invalid vehicleId' }
    params.vehicleId = vehicleId
  }
  const investorId = sp.get('investorId')
  if (investorId) {
    if (!isObjectIdString(investorId)) return { error: 'Invalid investorId' }
    params.investorId = investorId
  }
  const ownership = sp.get('ownership')
  if (ownership) {
    if (!['COMPANY', 'INVESTOR', 'ALL'].includes(ownership)) return { error: 'Invalid ownership' }
    params.ownership = ownership as FleetParams['ownership']
  }
  params.investorBearsExpenses = sp.get('investorBearsExpenses') === 'true'
  return { params }
}
