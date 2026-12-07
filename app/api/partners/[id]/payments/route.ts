export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import connectDB from '@/lib/db'
import Partner from '@/lib/models/Partner'
import PartnerPayment from '@/lib/models/PartnerPayment'
import '@/lib/models/User'
import { isObjectIdString } from '@/lib/utils/objectId'
import {
  createPartnerPaymentSchema,
  parsePaymentDate,
  isTooFarInFuture,
  round2,
  zodMessage,
  readJson,
  zodFieldErrors,
  PARTNER_PAYMENT_METHODS,
} from '@/lib/validation/partner'
import { authorize, buildPaymentFilter, paymentTotals } from '@/lib/services/partnerService'
import { logger } from '@/lib/utils/performance'

// GET - payment history (newest first) with total paid and totals by method
export async function GET(request: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise
  try {
    const auth = await authorize()
    if (auth.error) return auth.error
    if (!isObjectIdString(params.id)) {
      return NextResponse.json({ error: 'Invalid partner id' }, { status: 400 })
    }

    await connectDB()
    const partner = await Partner.findById(params.id).lean()
    if (!partner) return NextResponse.json({ error: 'Partner not found' }, { status: 404 })

    const sp = request.nextUrl.searchParams
    const method = sp.get('method')
    const filter = buildPaymentFilter({
      partnerId: params.id,
      dateFrom: sp.get('dateFrom'),
      dateTo: sp.get('dateTo'),
      method: method && (PARTNER_PAYMENT_METHODS as readonly string[]).includes(method) ? method : null,
    })

    // Same paging as the other lists: ?page=1&limit=10 -> { pagination: { page, limit, total, pages } }
    const page = Math.max(parseInt(sp.get('page') || '1') || 1, 1)
    const limit = Math.min(Math.max(parseInt(sp.get('limit') || '10') || 10, 1), 100)
    const skip = (page - 1) * limit

    // totals (total paid, count, by method) always cover ALL payments that match the filters
    const [payments, totals] = await Promise.all([
      PartnerPayment.find(filter)
        .populate('createdBy', 'name')
        .sort({ paymentDate: -1, createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      paymentTotals(filter),
    ])

    return NextResponse.json({
      partner,
      payments,
      ...totals,
      pagination: { page, limit, total: totals.paymentCount, pages: Math.ceil(totals.paymentCount / limit) },
    })
  } catch (error: any) {
    logger.error('Error fetching partner payments:', error)
    return NextResponse.json({ error: error.message || 'Failed to fetch payments' }, { status: 500 })
  }
}

// POST - record a payment to this partner
export async function POST(request: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise
  try {
    const auth = await authorize()
    if (auth.error) return auth.error
    if (!isObjectIdString(params.id)) {
      return NextResponse.json({ error: 'Invalid partner id' }, { status: 400 })
    }

    await connectDB()

    const parsed = createPartnerPaymentSchema.safeParse(await readJson(request))
    if (!parsed.success) {
      return NextResponse.json({ error: zodMessage(parsed.error), fieldErrors: zodFieldErrors(parsed.error) }, { status: 400 })
    }

    const partner = await Partner.findById(params.id).lean()
    if (!partner) return NextResponse.json({ error: 'Partner not found' }, { status: 404 })
    if ((partner as any).status !== 'ACTIVE') {
      return NextResponse.json(
        { error: 'This partner is inactive. Activate them before recording a payment.' },
        { status: 400 }
      )
    }

    const paymentDate = parsePaymentDate(parsed.data.paymentDate)
    if (isTooFarInFuture(paymentDate)) {
      return NextResponse.json({ error: 'Payment date cannot be in the future' }, { status: 400 })
    }

    const payment = await PartnerPayment.create({
      partner: params.id,
      amount: round2(parsed.data.amount),
      paymentDate,
      method: parsed.data.method,
      reference: parsed.data.reference,
      notes: parsed.data.notes,
      createdBy: auth.user!._id,
    })

    try {
      const { logAudit } = await import('@/lib/services/auditLogService')
      await logAudit({
        auditType: 'FINANCIAL_TRANSACTION',
        severity: 'MEDIUM',
        title: 'Partner payment recorded',
        description: `AED ${payment.amount} paid to partner ${(partner as any).name} (${payment.method})`,
        entityType: 'PartnerPayment',
        entityId: String(payment._id),
        financialAmount: payment.amount,
        afterState: { partner: params.id, amount: payment.amount, method: payment.method },
        userId: String(auth.user!._id),
      })
    } catch (auditError) {
      logger.error('Partner payment audit failed:', auditError)
    }

    return NextResponse.json({ payment }, { status: 201 })
  } catch (error: any) {
    logger.error('Error recording partner payment:', error)
    return NextResponse.json({ error: error.message || 'Failed to record payment' }, { status: 500 })
  }
}
