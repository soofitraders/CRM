export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import connectDB from '@/lib/db'
import PartnerPayment from '@/lib/models/PartnerPayment'
import { isObjectIdString } from '@/lib/utils/objectId'
import {
  updatePartnerPaymentSchema,
  parsePaymentDate,
  isTooFarInFuture,
  round2,
  zodMessage,
  readJson,
  zodFieldErrors,
} from '@/lib/validation/partner'
import { authorize, PARTNER_EDIT_ROLES } from '@/lib/services/partnerService'
import { logger } from '@/lib/utils/performance'

async function audit(userId: string, title: string, payment: any, before?: any) {
  try {
    const { logAudit } = await import('@/lib/services/auditLogService')
    await logAudit({
      auditType: 'FINANCIAL_TRANSACTION',
      severity: 'MEDIUM',
      title,
      description: `${title}: AED ${payment.amount} (${payment.method})`,
      entityType: 'PartnerPayment',
      entityId: String(payment._id),
      financialAmount: payment.amount,
      beforeState: before,
      afterState: { amount: payment.amount, method: payment.method, isDeleted: payment.isDeleted },
      userId,
    })
  } catch (e) {
    logger.error('Partner payment audit failed:', e)
  }
}

// PATCH - edit a payment (admins only)
export async function PATCH(request: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise
  try {
    const auth = await authorize(PARTNER_EDIT_ROLES)
    if (auth.error) return auth.error
    if (!isObjectIdString(params.id)) {
      return NextResponse.json({ error: 'Invalid payment id' }, { status: 400 })
    }

    await connectDB()

    const parsed = updatePartnerPaymentSchema.safeParse(await readJson(request))
    if (!parsed.success) {
      return NextResponse.json({ error: zodMessage(parsed.error), fieldErrors: zodFieldErrors(parsed.error) }, { status: 400 })
    }

    const payment = await PartnerPayment.findOne({ _id: params.id, isDeleted: false })
    if (!payment) return NextResponse.json({ error: 'Payment not found' }, { status: 404 })

    const before = { amount: payment.amount, method: payment.method, paymentDate: payment.paymentDate }
    const d = parsed.data
    if (d.amount !== undefined) payment.amount = round2(d.amount)
    if (d.method !== undefined) payment.method = d.method
    if (d.paymentDate !== undefined) {
      const date = parsePaymentDate(d.paymentDate)
      if (isTooFarInFuture(date)) {
        return NextResponse.json({ error: 'Payment date cannot be in the future' }, { status: 400 })
      }
      payment.paymentDate = date
    }
    if ('reference' in d) payment.reference = d.reference
    if ('notes' in d) payment.notes = d.notes
    await payment.save()

    await audit(String(auth.user!._id), 'Partner payment edited', payment, before)
    return NextResponse.json({ payment })
  } catch (error: any) {
    logger.error('Error updating partner payment:', error)
    return NextResponse.json({ error: error.message || 'Failed to update payment' }, { status: 500 })
  }
}

// DELETE - soft delete (admins only), so history and totals stay traceable
export async function DELETE(_request: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise
  try {
    const auth = await authorize(PARTNER_EDIT_ROLES)
    if (auth.error) return auth.error
    if (!isObjectIdString(params.id)) {
      return NextResponse.json({ error: 'Invalid payment id' }, { status: 400 })
    }

    await connectDB()
    // One atomic step: only the request that actually flips isDeleted gets to log the audit row.
    const payment = await PartnerPayment.findOneAndUpdate(
      { _id: params.id, isDeleted: false },
      { $set: { isDeleted: true } },
      { new: true }
    )
    if (!payment) return NextResponse.json({ error: 'Payment not found' }, { status: 404 })

    await audit(String(auth.user!._id), 'Partner payment deleted', payment)
    return NextResponse.json({ success: true })
  } catch (error: any) {
    logger.error('Error deleting partner payment:', error)
    return NextResponse.json({ error: error.message || 'Failed to delete payment' }, { status: 500 })
  }
}
