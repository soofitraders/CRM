/**
 * Fleet profitability: what each vehicle cost, earned and left over, for company-owned and
 * investor-owned cars. One place for the money rules so every report agrees.
 *
 * RULES (kept simple on purpose, and written so nothing is counted twice)
 *
 *  Revenue         Non-voided invoice lines, VAT excluded, deposits excluded, by invoice issue date.
 *                  A car with no invoices at all falls back to its bookings (flagged BOOKINGS).
 *  VAT collected   Shown on its own line. It is not income.
 *  Expenses        Garage/maintenance (from the maintenance records, once), taxes & fees (fines,
 *                  taxes, insurance/registration) and every other expense recorded on the car.
 *                  - an expense created by a maintenance job is skipped (the job itself is counted)
 *                  - investor payouts / salaries are never vehicle expenses
 *  Purchase cost   Vehicle.purchasePrice (what the company paid, or what the investor put in).
 *                  Falls back to "Vehicle Purchase" expenses. Shown separately and never part of
 *                  the period's profit. "Recovered" = all-time profit / purchase cost.
 *
 *  Company car     net profit = revenue - expenses
 *  Investor car    commission        = revenue x investor commission % (default 20)
 *                  investor share    = revenue - commission
 *                  expenses          = borne by the company (default) or charged to the investor
 *                  investor net      = share - expenses charged to the investor
 *                  company profit    = commission - expenses borne by the company
 *                  Payouts already made are shown against the share (balance), and are NOT
 *                  subtracted again from profit: they are the investor's share leaving, not a cost.
 */
import connectDB from '@/lib/db'
import mongoose from 'mongoose'
import Vehicle from '@/lib/models/Vehicle'
import Booking from '@/lib/models/Booking'
import Invoice from '@/lib/models/Invoice'
import Expense from '@/lib/models/Expense'
import ExpenseCategory from '@/lib/models/ExpenseCategory'
import MaintenanceRecord from '@/lib/models/MaintenanceRecord'
import InvestorProfile from '@/lib/models/InvestorProfile'
import InvestorPayout from '@/lib/models/InvestorPayout'
import '@/lib/models/User'
import { calculateBookingAmounts, bookingTaxPercent } from '@/lib/utils/bookingPricing'

export const DEFAULT_COMMISSION_PERCENT = 20
const TAX_FEE_CODES = new Set(['FINES', 'TAXES_FEES', 'INSURANCE_REGISTRATION'])
const round2 = (n: number) => Math.round(n * 100) / 100

export interface FleetParams {
  dateFrom?: Date
  dateTo?: Date
  vehicleId?: string
  investorId?: string
  ownership?: 'COMPANY' | 'INVESTOR' | 'ALL'
  /** false (default): the company pays garage/maintenance/fees on investor cars */
  investorBearsExpenses?: boolean
}

export interface VehicleProfitRow {
  vehicleId: string
  plateNumber: string
  brand: string
  model: string
  year: number
  ownershipType: 'COMPANY' | 'INVESTOR'
  investorId: string | null
  investorName: string | null
  commissionPercent: number | null

  purchaseCost: number | null
  purchaseDate: string | null
  purchaseSource: 'VEHICLE' | 'EXPENSE' | 'NONE'

  revenue: number
  vatCollected: number
  revenueSource: 'INVOICES' | 'BOOKINGS' | 'NONE'
  invoicesCount: number

  maintenance: number
  taxesFees: number
  otherExpenses: number
  totalExpenses: number

  /** company cars: revenue - expenses. Investor cars: same figure, before the split below */
  operatingProfit: number

  // investor cars only (0 for company cars)
  commission: number
  investorShare: number
  expensesChargedToInvestor: number
  expensesBorneByCompany: number
  investorNetProfit: number

  /** what the company keeps from this car (company car: its profit; investor car: commission - expenses it bears) */
  companyProfit: number
  /** all-time profit of the owner (company or investor) divided by purchase cost, in % */
  recoveredPercent: number | null
}

export interface Totals {
  vehicles: number
  purchaseCost: number
  purchaseMissing: number
  revenue: number
  vatCollected: number
  maintenance: number
  taxesFees: number
  otherExpenses: number
  totalExpenses: number
  operatingProfit: number
  commission: number
  investorShare: number
  expensesChargedToInvestor: number
  expensesBorneByCompany: number
  investorNetProfit: number
  companyProfit: number
}

export interface InvestorRow {
  investorId: string
  name: string
  commissionPercent: number
  vehicles: number
  investment: number
  investmentMissing: number
  revenue: number
  vatCollected: number
  maintenance: number
  taxesFees: number
  otherExpenses: number
  totalExpenses: number
  commission: number
  investorShare: number
  expensesChargedToInvestor: number
  expensesBorneByCompany: number
  investorNetProfit: number
  companyProfit: number
  payoutsPaid: number
  payoutsPending: number
  /** share earned in the period minus payouts already paid in the period */
  balance: number
}

export interface FleetReport {
  rows: VehicleProfitRow[]
  company: Totals
  investor: Totals
  fleet: Totals
  investors: InvestorRow[]
  meta: {
    dateFrom: string | null
    dateTo: string | null
    investorBearsExpenses: boolean
    basis: string
  }
}

interface Collected {
  revenue: number
  vat: number
  source: 'INVOICES' | 'BOOKINGS' | 'NONE'
  invoices: number
  maintenance: number
  taxesFees: number
  other: number
}

const emptyTotals = (): Totals => ({
  vehicles: 0, purchaseCost: 0, purchaseMissing: 0, revenue: 0, vatCollected: 0, maintenance: 0,
  taxesFees: 0, otherExpenses: 0, totalExpenses: 0, operatingProfit: 0, commission: 0,
  investorShare: 0, expensesChargedToInvestor: 0, expensesBorneByCompany: 0,
  investorNetProfit: 0, companyProfit: 0,
})

const inRange = (d: any, from?: Date, to?: Date) => {
  if (!from && !to) return true
  if (!d) return false
  const t = new Date(d).getTime()
  if (isNaN(t)) return false
  return (!from || t >= from.getTime()) && (!to || t <= to.getTime())
}

/** Revenue and expenses for the given vehicles, optionally limited to a date range. */
async function collect(
  vehicleIds: mongoose.Types.ObjectId[],
  from: Date | undefined,
  to: Date | undefined,
  categoryCode: Map<string, string>
): Promise<Map<string, Collected>> {
  const out = new Map<string, Collected>()
  for (const id of vehicleIds) {
    out.set(String(id), { revenue: 0, vat: 0, source: 'NONE', invoices: 0, maintenance: 0, taxesFees: 0, other: 0 })
  }

  // ---- revenue ------------------------------------------------------------
  const bookings: any[] = await Booking.find({ vehicle: { $in: vehicleIds } })
    .select('vehicle status startDateTime endDateTime rentalType baseRate discounts taxPercent taxes totalAmount')
    .lean()
  const bookingVehicle = new Map<string, string>()
  for (const b of bookings) bookingVehicle.set(String(b._id), String(b.vehicle))

  // Old invoices may still store the booking link as text, so look for both forms
  const objIds = bookings.map((b) => b._id)
  const strIds = bookings.map((b) => String(b._id))
  const invoices: any[] = objIds.length
    ? await (Invoice.collection as any)
        .find({ booking: { $in: [...objIds, ...strIds] } })
        .project({ booking: 1, items: 1, subtotal: 1, taxAmount: 1, issueDate: 1, status: 1 })
        .toArray()
    : []

  const hasInvoices = new Set<string>()
  for (const inv of invoices) {
    const vid = bookingVehicle.get(String(inv.booking))
    if (!vid) continue
    // A car that has (or had) invoices is measured by its invoices only. A VOID invoice earns
    // nothing, but it must not send the car back to the "price the bookings" fallback below.
    hasInvoices.add(vid)
    if (inv.status === 'VOID') continue
    if (!inRange(inv.issueDate, from, to)) continue
    // revenue = every line except the deposit credit (a deposit is not income)
    const lines: any[] = Array.isArray(inv.items) ? inv.items : []
    const net = lines.length
      ? lines.filter((l) => !String(l.label || '').toLowerCase().includes('deposit')).reduce((s, l) => s + (Number(l.amount) || 0), 0)
      : Number(inv.subtotal) || 0
    const c = out.get(vid)!
    c.revenue += net
    c.vat += Number(inv.taxAmount) || 0
    c.invoices += 1
    c.source = 'INVOICES'
  }

  // a car with no invoices at all: use its (non-cancelled) bookings, ex VAT
  for (const b of bookings) {
    const vid = String(b.vehicle)
    if (hasInvoices.has(vid)) continue
    if (String(b.status).toUpperCase() === 'CANCELLED' || !b.startDateTime || b.baseRate == null) continue
    if (!inRange(b.startDateTime, from, to)) continue
    const priced = calculateBookingAmounts({
      rentalType: b.rentalType ?? 'DAILY',
      baseRate: Number(b.baseRate) || 0,
      discounts: Number(b.discounts) || 0,
      taxPercent: bookingTaxPercent(b),
      startDateTime: b.startDateTime,
      endDateTime: b.endDateTime,
    })
    const c = out.get(vid)!
    c.revenue += priced.subtotal
    c.vat += priced.taxAmount
    c.source = 'BOOKINGS'
  }

  // ---- expenses -----------------------------------------------------------
  const expenseFilter: any = { vehicle: { $in: vehicleIds }, isDeleted: { $ne: true } }
  if (from || to) {
    expenseFilter.dateIncurred = {}
    if (from) expenseFilter.dateIncurred.$gte = from
    if (to) expenseFilter.dateIncurred.$lte = to
  }
  const expenses: any[] = await Expense.find(expenseFilter).select('vehicle amount category maintenanceRecord').lean()
  for (const e of expenses) {
    if (e.maintenanceRecord) continue // counted from the maintenance record below
    const code = categoryCode.get(String(e.category)) || ''
    if (code === 'VEHICLE_PURCHASE' || code === 'INVESTOR_PAYOUTS' || code === 'SALARIES') continue
    const c = out.get(String(e.vehicle))
    if (!c) continue
    const amt = Number(e.amount) || 0
    if (TAX_FEE_CODES.has(code)) c.taxesFees += amt
    else c.other += amt
  }

  // ---- maintenance (by the date the work happened) ------------------------
  const jobs: any[] = await MaintenanceRecord.find({ vehicle: { $in: vehicleIds } })
    .select('vehicle cost completedDate scheduledDate createdAt')
    .lean()
  for (const m of jobs) {
    const when = m.completedDate || m.scheduledDate || m.createdAt
    if (!inRange(when, from, to)) continue
    const c = out.get(String(m.vehicle))
    if (c) c.maintenance += Number(m.cost) || 0
  }
  return out
}

export async function getFleetProfitability(params: FleetParams = {}): Promise<FleetReport> {
  await connectDB()
  const { dateFrom, dateTo, vehicleId, investorId, ownership = 'ALL', investorBearsExpenses = false } = params

  // ---- which vehicles -------------------------------------------------------
  const vehicleFilter: any = {}
  if (ownership !== 'ALL') vehicleFilter.ownershipType = ownership
  if (vehicleId) vehicleFilter._id = vehicleId
  if (investorId) {
    vehicleFilter.investor = investorId
    vehicleFilter.ownershipType = 'INVESTOR'
  }
  const vehicles: any[] = await Vehicle.find(vehicleFilter)
    .select('+purchasePrice +purchaseDate plateNumber brand model year ownershipType investor')
    .sort({ plateNumber: 1 })
    .lean()
  const vehicleIds = vehicles.map((v) => v._id as mongoose.Types.ObjectId)

  const categories: any[] = await ExpenseCategory.find({}).select('code').lean()
  const categoryCode = new Map<string, string>(categories.map((c) => [String(c._id), c.code]))
  const purchaseCategoryId = categories.find((c) => c.code === 'VEHICLE_PURCHASE')?._id

  const investorIds = Array.from(new Set(vehicles.filter((v) => v.investor).map((v) => String(v.investor))))
  const profiles: any[] = investorIds.length
    ? await InvestorProfile.find({ _id: { $in: investorIds } })
        .select('+commissionPercent user companyName')
        .populate('user', 'name')
        .lean()
    : []
  const profileById = new Map<string, any>(profiles.map((p) => [String(p._id), p]))

  // ---- numbers: the chosen period, and all-time (for "recovered") ----------------
  const period = await collect(vehicleIds, dateFrom, dateTo, categoryCode)
  const isAllTime = !dateFrom && !dateTo
  const allTime = isAllTime ? period : await collect(vehicleIds, undefined, undefined, categoryCode)

  // purchase price fallback: "Vehicle Purchase" expenses
  const purchaseFromExpenses = new Map<string, number>()
  if (purchaseCategoryId && vehicleIds.length) {
    const pe: any[] = await Expense.find({ vehicle: { $in: vehicleIds }, category: purchaseCategoryId, isDeleted: { $ne: true } })
      .select('vehicle amount')
      .lean()
    for (const e of pe) purchaseFromExpenses.set(String(e.vehicle), (purchaseFromExpenses.get(String(e.vehicle)) || 0) + (Number(e.amount) || 0))
  }

  const split = (c: Collected, v: any, commissionPercent: number | null) => {
    const totalExpenses = c.maintenance + c.taxesFees + c.other
    const operatingProfit = c.revenue - totalExpenses
    if (v.ownershipType !== 'INVESTOR') {
      return { totalExpenses, operatingProfit, commission: 0, investorShare: 0, charged: 0, borne: 0, investorNet: 0, companyProfit: operatingProfit }
    }
    const pct = commissionPercent ?? DEFAULT_COMMISSION_PERCENT
    const commission = (c.revenue * pct) / 100
    const investorShare = c.revenue - commission
    const charged = investorBearsExpenses ? totalExpenses : 0
    const borne = totalExpenses - charged
    return { totalExpenses, operatingProfit, commission, investorShare, charged, borne, investorNet: investorShare - charged, companyProfit: commission - borne }
  }

  // ---- rows -----------------------------------------------------------------------
  const rows: VehicleProfitRow[] = vehicles.map((v) => {
    const id = String(v._id)
    const profile = v.investor ? profileById.get(String(v.investor)) : null
    const pct: number | null = v.ownershipType === 'INVESTOR' ? (typeof profile?.commissionPercent === 'number' ? profile.commissionPercent : DEFAULT_COMMISSION_PERCENT) : null
    const c = period.get(id)!
    const s = split(c, v, pct)

    let purchaseCost: number | null = null
    let purchaseSource: VehicleProfitRow['purchaseSource'] = 'NONE'
    if (typeof v.purchasePrice === 'number') { purchaseCost = v.purchasePrice; purchaseSource = 'VEHICLE' }
    else if (purchaseFromExpenses.has(id)) { purchaseCost = purchaseFromExpenses.get(id)!; purchaseSource = 'EXPENSE' }

    let recovered: number | null = null
    if (purchaseCost && purchaseCost > 0) {
      const sAll = split(allTime.get(id)!, v, pct)
      const ownerAllTime = v.ownershipType === 'INVESTOR' ? sAll.investorNet : sAll.operatingProfit
      recovered = round2((ownerAllTime / purchaseCost) * 100)
    }

    return {
      vehicleId: id, plateNumber: v.plateNumber, brand: v.brand, model: v.model, year: v.year,
      ownershipType: v.ownershipType, investorId: v.investor ? String(v.investor) : null,
      investorName: profile ? (profile.companyName || profile.user?.name || null) : null,
      commissionPercent: pct,
      purchaseCost, purchaseDate: v.purchaseDate ? new Date(v.purchaseDate).toISOString() : null, purchaseSource,
      revenue: round2(c.revenue), vatCollected: round2(c.vat), revenueSource: c.source, invoicesCount: c.invoices,
      maintenance: round2(c.maintenance), taxesFees: round2(c.taxesFees), otherExpenses: round2(c.other),
      totalExpenses: round2(s.totalExpenses), operatingProfit: round2(s.operatingProfit),
      commission: round2(s.commission), investorShare: round2(s.investorShare),
      expensesChargedToInvestor: round2(s.charged), expensesBorneByCompany: round2(s.borne),
      investorNetProfit: round2(s.investorNet), companyProfit: round2(s.companyProfit),
      recoveredPercent: recovered,
    }
  })

  // ---- totals ------------------------------------------------------------------------
  const add = (t: Totals, r: VehicleProfitRow) => {
    t.vehicles += 1
    if (r.purchaseCost == null) t.purchaseMissing += 1
    else t.purchaseCost += r.purchaseCost
    t.revenue += r.revenue; t.vatCollected += r.vatCollected; t.maintenance += r.maintenance
    t.taxesFees += r.taxesFees; t.otherExpenses += r.otherExpenses; t.totalExpenses += r.totalExpenses
    t.operatingProfit += r.operatingProfit; t.commission += r.commission; t.investorShare += r.investorShare
    t.expensesChargedToInvestor += r.expensesChargedToInvestor; t.expensesBorneByCompany += r.expensesBorneByCompany
    t.investorNetProfit += r.investorNetProfit; t.companyProfit += r.companyProfit
  }
  const roundTotals = (t: Totals): Totals => {
    for (const k of Object.keys(t) as (keyof Totals)[]) t[k] = round2(t[k])
    return t
  }
  const company = emptyTotals(), investor = emptyTotals(), fleet = emptyTotals()
  for (const r of rows) { add(fleet, r); add(r.ownershipType === 'INVESTOR' ? investor : company, r) }

  // ---- investor-wise ---------------------------------------------------------------
  const payoutsByInvestor = new Map<string, { paid: number; pending: number }>()
  if (investorIds.length) {
    const pf: any = { investor: { $in: investorIds }, status: { $in: ['PAID', 'PENDING', 'DRAFT'] } }
    if (dateFrom || dateTo) {
      // A payout period is a calendar range saved as whole UTC days (e.g. 30 Nov = 23:59:59.999Z).
      // Compare calendar DAYS, not local-time instants, or a month-end payout lands in the next day.
      const dayKey = (d: Date) =>
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      pf.periodTo = {}
      if (dateFrom) pf.periodTo.$gte = new Date(`${dayKey(dateFrom)}T00:00:00.000Z`)
      if (dateTo) pf.periodTo.$lte = new Date(`${dayKey(dateTo)}T23:59:59.999Z`)
    }
    const payouts: any[] = await InvestorPayout.find(pf).select('investor status totals').lean()
    for (const p of payouts) {
      const k = String(p.investor)
      const cur = payoutsByInvestor.get(k) || { paid: 0, pending: 0 }
      const amt = Number(p.totals?.netPayout) || 0
      if (p.status === 'PAID') cur.paid += amt
      else cur.pending += amt
      payoutsByInvestor.set(k, cur)
    }
  }
  const investors: InvestorRow[] = investorIds.map((iid) => {
    const mine = rows.filter((r) => r.investorId === iid)
    const profile = profileById.get(iid)
    const pay = payoutsByInvestor.get(iid) || { paid: 0, pending: 0 }
    const sum = (f: (r: VehicleProfitRow) => number) => round2(mine.reduce((s, r) => s + f(r), 0))
    const share = sum((r) => r.investorShare)
    return {
      investorId: iid,
      name: profile?.companyName || profile?.user?.name || 'Investor',
      commissionPercent: typeof profile?.commissionPercent === 'number' ? profile.commissionPercent : DEFAULT_COMMISSION_PERCENT,
      vehicles: mine.length,
      investment: sum((r) => r.purchaseCost ?? 0),
      investmentMissing: mine.filter((r) => r.purchaseCost == null).length,
      revenue: sum((r) => r.revenue), vatCollected: sum((r) => r.vatCollected),
      maintenance: sum((r) => r.maintenance), taxesFees: sum((r) => r.taxesFees), otherExpenses: sum((r) => r.otherExpenses),
      totalExpenses: sum((r) => r.totalExpenses), commission: sum((r) => r.commission), investorShare: share,
      expensesChargedToInvestor: sum((r) => r.expensesChargedToInvestor), expensesBorneByCompany: sum((r) => r.expensesBorneByCompany),
      investorNetProfit: sum((r) => r.investorNetProfit), companyProfit: sum((r) => r.companyProfit),
      payoutsPaid: round2(pay.paid), payoutsPending: round2(pay.pending), balance: round2(share - pay.paid),
    }
  }).sort((a, b) => a.name.localeCompare(b.name))

  return {
    rows,
    company: roundTotals(company), investor: roundTotals(investor), fleet: roundTotals(fleet),
    investors,
    meta: {
      dateFrom: dateFrom ? dateFrom.toISOString() : null,
      dateTo: dateTo ? dateTo.toISOString() : null,
      investorBearsExpenses,
      basis: 'Revenue = non-voided invoice lines by issue date, VAT and deposits excluded; expenses by date incurred, maintenance by service date.',
    },
  }
}
