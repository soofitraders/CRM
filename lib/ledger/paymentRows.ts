import type { FilterQuery } from 'mongoose'
import connectDB from '@/lib/db'
import LedgerEntry from '@/lib/models/LedgerEntry'
import Payment from '@/lib/models/Payment'
import { recomputeLedgerRunningBalances } from '@/lib/ledger/recomputeBalances'

/**
 * Payments -> ledger credits.
 *
 * Rule (unchanged): only payments that are SUCCESS count, and payments that belong to an invoice
 * are skipped, because the PAID invoice already shows that money (counting both would double it).
 */

export const n = (v: any) => {
  const x = Number(v)
  return isNaN(x) ? 0 : x
}
export const d = (v: any) => {
  if (!v) return new Date()
  const x = new Date(v)
  return isNaN(x.getTime()) ? new Date() : x
}
export const s = (v: any, fb = '') => {
  if (!v) return fb
  if (typeof v === 'object' && !Array.isArray(v)) return String(v.name ?? v.title ?? v.label ?? fb)
  return String(v)
}
export const f = (obj: any, ...keys: string[]) => {
  for (const k of keys) if (obj[k] !== undefined && obj[k] !== null) return obj[k]
  return null
}

/** Payments that should be in the ledger (SUCCESS and not linked to an invoice) */
export const LEDGER_PAYMENT_FILTER: FilterQuery<any> = {
  status: 'SUCCESS',
  $or: [{ invoice: { $exists: false } }, { invoice: null }],
}

/** The ledger row for one payment (same fields the manual Sync has always used) */
export function paymentToLedgerData(doc: any): { entryType: string; data: Record<string, any> } {
  const amount = n(f(doc, 'amount', 'totalAmount', 'paidAmount'))
  const date = d(f(doc, 'date', 'paymentDate', 'paidAt', 'createdAt'))
  const method = s(f(doc, 'paymentMethod', 'method', 'type'), 'Cash')
  const bookingId = f(doc, 'bookingId', 'booking')
  const customerId = f(doc, 'customerId', 'customer', 'clientId')
  const typeStr = s(f(doc, 'type', 'paymentType')).toLowerCase()
  const isDeposit = typeStr.includes('deposit')
  const entryType = isDeposit ? 'SECURITY_DEPOSIT' : 'BOOKING_PAYMENT'
  return {
    entryType,
    data: {
      date,
      direction: 'CREDIT',
      amount,
      description: isDeposit ? 'Security deposit received' : 'Booking payment received',
      category: isDeposit ? 'Security Deposit' : 'Booking Payment',
      accountLabel: method,
      accountType: method.toLowerCase().includes('bank') ? 'BANK' : 'CASH',
      bookingId: bookingId ?? undefined,
      customerId: customerId ?? undefined,
      note: s(f(doc, 'notes', 'note', 'remarks')),
      isReconciled: true,
    },
  }
}

let running: Promise<number> | null = null

/**
 * Adds a ledger credit for every successful payment that is not in the ledger yet, so a new
 * payment shows up without anyone clicking "Sync All Data". It only ADDS rows (never deletes or
 * changes anything), so it is safe to run on every ledger load. Returns how many rows it added.
 */
export function importMissingPayments(): Promise<number> {
  if (running) return running // one at a time per server, so two page loads cannot add the same row twice
  running = (async () => {
    await connectDB()
    const [paymentIds, ledgerRefs] = await Promise.all([
      Payment.find(LEDGER_PAYMENT_FILTER).select('_id').lean(),
      LedgerEntry.distinct('referenceId', { referenceModel: 'Payment' }),
    ])
    const have = new Set((ledgerRefs as any[]).map((x) => String(x)))
    const missing = paymentIds.map((p: any) => p._id).filter((id: any) => !have.has(String(id)))
    if (missing.length === 0) return 0

    const docs = await Payment.find({ _id: { $in: missing } }).lean()
    let added = 0
    for (const doc of docs as any[]) {
      const { entryType, data } = paymentToLedgerData(doc)
      if (data.amount <= 0) continue
      const res = await LedgerEntry.updateOne(
        { referenceModel: 'Payment', referenceId: doc._id, entryType },
        { $setOnInsert: { ...data, referenceModel: 'Payment', referenceId: doc._id, entryType, currency: 'AED', isVoided: false } },
        { upsert: true }
      )
      if (res.upsertedCount) added++
    }
    if (added > 0) await recomputeLedgerRunningBalances()
    return added
  })().finally(() => {
    running = null
  })
  return running
}
