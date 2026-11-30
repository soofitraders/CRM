import connectDB from '@/lib/db'
import InvestorProfile from '@/lib/models/InvestorProfile'
import Vehicle from '@/lib/models/Vehicle'
import Booking from '@/lib/models/Booking'
import Invoice from '@/lib/models/Invoice'
import ExpenseCategory from '@/lib/models/ExpenseCategory'
import Expense from '@/lib/models/Expense'
import Payment from '@/lib/models/Payment'
import InvestorPayout from '@/lib/models/InvestorPayout'
import User from '@/lib/models/User'
import mongoose from 'mongoose'
import { startOfDay, endOfDay } from 'date-fns'
import { format } from 'date-fns'
import type { IUser } from '@/lib/models/User'
import { logger } from '@/lib/utils/performance'
import { calculateBookingAmounts, bookingTaxPercent } from '@/lib/utils/bookingPricing'

const DEFAULT_COMMISSION_PERCENT = 20

/** Business-rule violation: routes map `status` (400/409) to the HTTP response. */
export class PayoutRuleError extends Error {
  status: number
  constructor(message: string, status = 409) {
    super(message)
    this.name = 'PayoutRuleError'
    this.status = status
  }
}

/** Allowed status transitions. PAID and CANCELLED are final. */
const PAYOUT_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['PENDING', 'PAID', 'CANCELLED'],
  PENDING: ['PAID', 'CANCELLED'],
  PAID: [],
  CANCELLED: [],
}

/** Payouts in these statuses reserve their period for the investor. */
const ACTIVE_PAYOUT_STATUSES = ['DRAFT', 'PENDING', 'PAID']

async function findOverlappingPayouts(
  investorId: string,
  periodFrom: Date,
  periodTo: Date,
  extra: Record<string, unknown> = {}
) {
  return InvestorPayout.find({
    investor: investorId,
    status: { $in: ACTIVE_PAYOUT_STATUSES },
    periodFrom: { $lte: periodTo },
    periodTo: { $gte: periodFrom },
    ...extra,
  })
    .select('periodFrom periodTo status')
    .lean()
}

export type InvestorPayoutPreview = {
  investorId: string
  investorName: string
  periodFrom: Date
  periodTo: Date
  branchId?: string
  totalRevenue: number
  commissionPercent: number
  commissionAmount: number
  netPayout: number
  breakdown: {
    vehicleId: string
    plateNumber: string
    brand: string
    model: string
    category: string
    bookingsCount: number
    revenue: number
  }[]
}

/**
 * Calculate investor payout preview without creating any records
 */
export async function calculateInvestorPayoutPreview(params: {
  investorId: string
  periodFrom: Date
  periodTo: Date
  branchId?: string
}): Promise<InvestorPayoutPreview> {
  await connectDB()

  const { investorId, periodFrom, periodTo, branchId } = params

  // Validate period
  if (periodFrom > periodTo) {
    throw new Error('Period from date must be before or equal to period to date')
  }

  // Load investor profile
  const investorProfile: any = await InvestorProfile.findById(investorId)
    .select('+commissionPercent')
    .populate('user', 'name email')
    .lean()

  if (!investorProfile) {
    throw new Error('Investor profile not found')
  }

  const investorUser = investorProfile.user as any
  // This investor's own commission, or the 20% default when none is set (so nothing changes
  // for investors that have no commission recorded)
  const investorCommissionPercent: number =
    typeof investorProfile.commissionPercent === 'number' ? investorProfile.commissionPercent : DEFAULT_COMMISSION_PERCENT
  const investorName = investorUser?.name || 'Unknown Investor'

  // Find all vehicles owned by this investor
  const vehicleFilter: any = {
    ownershipType: 'INVESTOR',
    investor: investorId,
  }

  if (branchId) {
    vehicleFilter.currentBranch = branchId
  }

  const investorVehicles = await Vehicle.find(vehicleFilter)
    .select('_id plateNumber brand model category')
    .lean()

  logger.log(`[InvestorPayout] Found ${investorVehicles.length} vehicles for investor ${investorId}`)
  logger.log(`[InvestorPayout] Vehicle filter:`, vehicleFilter)

  if (investorVehicles.length === 0) {
    return {
      investorId,
      investorName,
      periodFrom,
      periodTo,
      branchId,
      totalRevenue: 0,
      commissionPercent: investorCommissionPercent,
      commissionAmount: 0,
      netPayout: 0,
      breakdown: [],
    }
  }

  const vehicleIds = investorVehicles.map((v) => v._id)

  // Get bookings for these vehicles in the period
  const bookings = await Booking.find({
    vehicle: { $in: vehicleIds },
    startDateTime: {
      $lte: endOfDay(periodTo),
    },
    endDateTime: {
      $gte: startOfDay(periodFrom),
    },
    status: { $in: ['CONFIRMED', 'CHECKED_OUT', 'CHECKED_IN'] },
  })
    .populate('vehicle', 'plateNumber brand model category')
    .lean()

  logger.log(`[InvestorPayout] Found ${bookings.length} bookings for period ${format(periodFrom, 'yyyy-MM-dd')} to ${format(periodTo, 'yyyy-MM-dd')}`)

  // Initialize map for all investor vehicles
  const vehicleRevenueMap = new Map<string, { bookingsCount: number; revenue: number }>()
  investorVehicles.forEach((vehicle: any) => {
    vehicleRevenueMap.set(String(vehicle._id), { bookingsCount: 0, revenue: 0 })
  })

  // Revenue for the payout is the rental income BEFORE VAT (VAT belongs to the government) and
  // without the refundable deposit. This is the same amount the Fleet Profitability report uses.
  // Old invoices may store the booking link as text, so look for both forms.
  const bookingIds = bookings.map((b) => b._id)
  const invoices: any[] = bookingIds.length
    ? await (Invoice.collection as any)
        .find({
          booking: { $in: [...bookingIds, ...bookingIds.map((id: any) => String(id))] },
          status: { $in: ['ISSUED', 'PAID'] },
        })
        .project({ booking: 1, items: 1, subtotal: 1 })
        .toArray()
    : []

  logger.log(`[InvestorPayout] Found ${invoices.length} invoices for ${bookings.length} bookings`)

  // booking -> invoiced amount before VAT (every line except the deposit line)
  const invoiceMap = new Map<string, number>()
  invoices.forEach((invoice: any) => {
    const bookingId = String(invoice.booking)
    const lines: any[] = Array.isArray(invoice.items) ? invoice.items : []
    const net = lines.length
      ? lines
          .filter((l) => !String(l.label || '').toLowerCase().includes('deposit'))
          .reduce((sum, l) => sum + (Number(l.amount) || 0), 0)
      : Number(invoice.subtotal) || 0
    invoiceMap.set(bookingId, (invoiceMap.get(bookingId) || 0) + net)
  })

  // Calculate revenue per vehicle based on bookings
  bookings.forEach((booking: any) => {
    const vehicle = booking.vehicle as any
    const vehicleId = String(vehicle?._id || booking.vehicle)

    if (!vehicleRevenueMap.has(vehicleId)) {
      vehicleRevenueMap.set(vehicleId, { bookingsCount: 0, revenue: 0 })
    }

    const vehicleData = vehicleRevenueMap.get(vehicleId)!
    vehicleData.bookingsCount += 1

    // Invoiced amount before VAT if there is an invoice, otherwise the booking priced before VAT
    const bookingId = String(booking._id)
    let revenue = invoiceMap.get(bookingId)
    if (revenue === undefined) {
      revenue = calculateBookingAmounts({
        rentalType: booking.rentalType ?? 'DAILY',
        baseRate: Number(booking.baseRate) || 0,
        discounts: Number(booking.discounts) || 0,
        taxPercent: bookingTaxPercent(booking),
        startDateTime: booking.startDateTime,
        endDateTime: booking.endDateTime,
      }).subtotal
    }
    vehicleData.revenue += revenue
  })

  // Build breakdown
  const breakdown = investorVehicles.map((vehicle: any) => {
    const vehicleData = vehicleRevenueMap.get(String(vehicle._id)) || {
      bookingsCount: 0,
      revenue: 0,
    }

    return {
      vehicleId: String(vehicle._id),
      plateNumber: vehicle.plateNumber,
      brand: vehicle.brand,
      model: vehicle.model,
      category: vehicle.category,
      bookingsCount: vehicleData.bookingsCount,
      revenue: vehicleData.revenue,
    }
  })

  // Calculate totals
  const totalRevenue = breakdown.reduce((sum, item) => sum + item.revenue, 0)
  const commissionPercent = investorCommissionPercent
  const commissionAmount = (totalRevenue * commissionPercent) / 100
  const netPayout = totalRevenue - commissionAmount

  logger.log(`[InvestorPayout] Calculated totals:`, {
    totalRevenue,
    commissionPercent,
    commissionAmount,
    netPayout,
    breakdownCount: breakdown.length,
  })

  return {
    investorId,
    investorName,
    periodFrom,
    periodTo,
    branchId,
    totalRevenue,
    commissionPercent,
    commissionAmount,
    netPayout,
    breakdown,
  }
}

/**
 * Create investor payout with automatically linked expense and optional payment
 */
export async function createInvestorPayoutWithExpenseAndPayment(
  input: {
    investorId: string
    periodFrom: Date
    periodTo: Date
    branchId?: string
    notes?: string
    createPayment?: boolean
    paymentMethod?: 'BANK_TRANSFER' | 'CASH' | 'OTHER'
  },
  currentUser: IUser
) {
  await connectDB()

  if (input.periodFrom > input.periodTo) {
    throw new PayoutRuleError('Period From must be on or before Period To', 400)
  }

  // Never pay the same earnings twice: reject overlap with any non-cancelled payout
  const overlapping = await findOverlappingPayouts(input.investorId, input.periodFrom, input.periodTo)
  if (overlapping.length > 0) {
    const o: any = overlapping[0]
    throw new PayoutRuleError(
      `This investor already has a ${String(o.status).toLowerCase()} payout for ${new Date(o.periodFrom).toISOString().slice(0, 10)} to ${new Date(o.periodTo).toISOString().slice(0, 10)} that overlaps this period. Cancel it first or choose a non-overlapping period.`
    )
  }

  // Ensure default categories exist
  await ExpenseCategory.ensureDefaultCategories()

  // Find Investor Payouts category
  const payoutCategory = await ExpenseCategory.findOne({ code: 'INVESTOR_PAYOUTS' })
  if (!payoutCategory) {
    throw new Error('Investor Payouts category not found. Please ensure default categories are created.')
  }

  // Calculate preview
  const preview = await calculateInvestorPayoutPreview({
    investorId: input.investorId,
    periodFrom: input.periodFrom,
    periodTo: input.periodTo,
    branchId: input.branchId,
  })

  if (preview.netPayout <= 0) {
    throw new PayoutRuleError('Net payout must be greater than zero for this period (no payable revenue found)', 400)
  }

  // Format period for description
  const formattedPeriod = `${format(input.periodFrom, 'MMM yyyy')} - ${format(input.periodTo, 'MMM yyyy')}`

  // Create Expense first
  const expense = await Expense.create({
    category: payoutCategory._id,
    description: `Investor Payout - ${preview.investorName} - ${formattedPeriod}`,
    amount: preview.netPayout,
    currency: 'AED',
    dateIncurred: input.periodTo, // End of period
    branchId: input.branchId,
    createdBy: currentUser._id,
    investorPayout: undefined, // Will be set after payout creation
    isDeleted: false,
  })

  // Create Payment if requested
  let paymentId: mongoose.Types.ObjectId | undefined
  if (input.createPayment) {
    const payment = await Payment.create({
      booking: undefined,
      amount: preview.netPayout,
      method: input.paymentMethod || 'BANK_TRANSFER',
      status: 'PENDING',
      transactionId: undefined,
      gatewayReference: undefined,
      paidAt: undefined,
    })
    paymentId = payment._id as mongoose.Types.ObjectId
  }

  // Create InvestorPayout
  const payout = await InvestorPayout.create({
    investor: input.investorId,
    periodFrom: input.periodFrom,
    periodTo: input.periodTo,
    branchId: input.branchId,
    totals: {
      totalRevenue: preview.totalRevenue,
      commissionPercent: preview.commissionPercent,
      commissionAmount: preview.commissionAmount,
      netPayout: preview.netPayout,
      breakdown: preview.breakdown.map((item) => ({
        vehicle: item.vehicleId,
        plateNumber: item.plateNumber,
        brand: item.brand,
        model: item.model,
        category: item.category,
        bookingsCount: item.bookingsCount,
        revenue: item.revenue,
      })),
    },
    status: input.createPayment ? 'PENDING' : 'DRAFT',
    payment: paymentId,
    expense: expense._id,
    notes: input.notes,
    createdBy: currentUser._id,
  })

  // Race guard: if a concurrent request created an overlapping payout first
  // (smaller _id), roll this one back so only one survives.
  const concurrent = await findOverlappingPayouts(
    input.investorId,
    input.periodFrom,
    input.periodTo,
    { _id: { $lt: payout._id } }
  )
  if (concurrent.length > 0) {
    await InvestorPayout.deleteOne({ _id: payout._id })
    await Expense.deleteOne({ _id: expense._id })
    if (paymentId) await Payment.deleteOne({ _id: paymentId })
    throw new PayoutRuleError('An overlapping payout for this investor was just created. Please refresh and review it.')
  }

  // Update expense with payout reference
  await Expense.findByIdAndUpdate(expense._id, {
    investorPayout: payout._id,
  })

  // Populate and return
  const populatedPayout = await InvestorPayout.findById(payout._id)
    .populate({
      path: 'investor',
      populate: {
        path: 'user',
        select: 'name email phone',
      },
    })
    .populate('expense', 'amount dateIncurred description')
    .populate('payment', 'amount method status transactionId paidAt')
    .populate('createdBy', 'name email')
    .lean()

  return populatedPayout
}

/**
 * Update investor payout status and linked payment/expense
 */
export async function updateInvestorPayoutStatus(
  id: string,
  updates: {
    status?: 'PENDING' | 'PAID' | 'CANCELLED'
    notes?: string
    paymentInfo?: {
      status?: 'PENDING' | 'SUCCESS' | 'FAILED' | 'REFUNDED'
      transactionId?: string
      paidAt?: Date
      method?: string
    }
  },
  currentUser: IUser
) {
  await connectDB()

  const payout = await InvestorPayout.findById(id)
    .populate('investor')
    .populate('payment')
    .populate('expense')
    .lean()

  if (!payout) {
    throw new PayoutRuleError('Investor payout not found', 404)
  }

  // Enforce status rules in the service so every caller (PATCH, DELETE) is covered
  const currentStatus = String((payout as any).status)
  if (updates.status && updates.status !== currentStatus) {
    const allowed = PAYOUT_TRANSITIONS[currentStatus] || []
    if (!allowed.includes(updates.status)) {
      throw new PayoutRuleError(
        currentStatus === 'PAID'
          ? 'A paid payout is final and cannot be changed, cancelled or deleted. Contact an administrator to reverse it.'
          : `Cannot change a ${currentStatus.toLowerCase()} payout to ${updates.status.toLowerCase()}`
      )
    }
  }
  if ((currentStatus === 'PAID' || currentStatus === 'CANCELLED') && updates.paymentInfo) {
    throw new PayoutRuleError(`Payment details of a ${currentStatus.toLowerCase()} payout cannot be changed`)
  }

  // Update payout status
  if (updates.status) {
    await InvestorPayout.findByIdAndUpdate(id, {
      status: updates.status,
    })
  }

  // Update notes
  if (updates.notes !== undefined) {
    await InvestorPayout.findByIdAndUpdate(id, {
      notes: updates.notes,
    })
  }

  // Update payment if provided
  if (updates.paymentInfo && (payout as any).payment) {
    const paymentId = (payout as any).payment._id || (payout as any).payment
    const paymentUpdates: any = {}

    if (updates.paymentInfo.status) {
      paymentUpdates.status = updates.paymentInfo.status
    }
    if (updates.paymentInfo.transactionId !== undefined) {
      paymentUpdates.transactionId = updates.paymentInfo.transactionId
    }
    if (updates.paymentInfo.paidAt !== undefined) {
      paymentUpdates.paidAt = updates.paymentInfo.paidAt
    }
    if (updates.paymentInfo.method) {
      paymentUpdates.method = updates.paymentInfo.method
    }

    if (Object.keys(paymentUpdates).length > 0) {
      await Payment.findByIdAndUpdate(paymentId, paymentUpdates)
    }
  }

  // Handle status changes
  if (updates.status === 'CANCELLED' && (payout as any).expense) {
    const expenseId = (payout as any).expense._id || (payout as any).expense
    await Expense.findByIdAndUpdate(expenseId, { isDeleted: true })
  }

  if (updates.status === 'PAID' && (payout as any).payment) {
    const paymentId = (payout as any).payment._id || (payout as any).payment
    const payment = await Payment.findById(paymentId)
    if (payment && payment.status !== 'SUCCESS') {
      await Payment.findByIdAndUpdate(paymentId, {
        status: 'SUCCESS',
        paidAt: updates.paymentInfo?.paidAt || new Date(),
      })
    }
  }

  // Return updated payout
  const updatedPayout = await InvestorPayout.findById(id)
    .populate({
      path: 'investor',
      populate: {
        path: 'user',
        select: 'name email phone',
      },
    })
    .populate('expense', 'amount dateIncurred description')
    .populate('payment', 'amount method status transactionId paidAt')
    .populate('createdBy', 'name email')
    .lean()

  return updatedPayout
}
