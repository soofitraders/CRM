import InvestorProfile from '@/lib/models/InvestorProfile'
import { isObjectIdString } from '@/lib/utils/objectId'
import { parseDay } from '@/lib/utils/fleetParams'

export type InvestorReportParamsResult =
  | { dateFrom?: Date; dateTo?: Date; investorId?: string }
  | { error: string; status: 400 | 404 }

/**
 * Checks the filters of the investor report (and its export): real calendar dates, dateFrom not
 * after dateTo, a well-formed investor id that exists. A mistake gets a clear 400 / 404, not a
 * 500 database error or an empty "successful" report. (Call after connecting to the database.)
 */
export async function parseInvestorReportParams(
  dateFromText: string | null,
  dateToText: string | null,
  investorId: string | undefined
): Promise<InvestorReportParamsResult> {
  let dateFrom: Date | undefined
  let dateTo: Date | undefined
  if (dateFromText) {
    const d = parseDay(dateFromText)
    if (!d) return { error: 'Invalid dateFrom', status: 400 }
    dateFrom = d
  }
  if (dateToText) {
    const d = parseDay(dateToText)
    if (!d) return { error: 'Invalid dateTo', status: 400 }
    dateTo = d
  }
  if (dateFrom && dateTo && dateFrom > dateTo) return { error: 'dateFrom must be before dateTo', status: 400 }
  if (investorId) {
    if (!isObjectIdString(investorId)) return { error: 'Invalid investorId', status: 400 }
    if (!(await InvestorProfile.exists({ _id: investorId }))) return { error: 'Investor not found', status: 404 }
  }
  return { dateFrom, dateTo, investorId }
}
