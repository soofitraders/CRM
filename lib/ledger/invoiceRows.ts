import connectDB from '@/lib/db'
import Invoice from '@/lib/models/Invoice'
import Payment from '@/lib/models/Payment'
import { n, d, s, f } from '@/lib/ledger/paymentRows'

/**
 * The ledger credits that PAID invoices should have.
 *
 * Rules (unchanged): only PAID invoices with an amount above zero, and not when the same booking
 * already has a stand-alone payment row (that would count the same money twice).
 */
export async function desiredInvoiceRows(): Promise<{ id: any; data: Record<string, any> }[]> {
  await connectDB()
  const docs = await Invoice.find({ status: 'PAID' }).lean()
  const standalone = await Payment.find({
    status: 'SUCCESS',
    booking: { $exists: true, $ne: null },
    $or: [{ invoice: { $exists: false } }, { invoice: null }],
  })
    .select('booking')
    .lean()
  const bookingsWithPayment = new Set(standalone.map((p: any) => String(p.booking)))

  const rows: { id: any; data: Record<string, any> }[] = []
  for (const doc of docs as any[]) {
    const amount = n(f(doc, 'total', 'totalAmount', 'grandTotal', 'invoiceAmount', 'netAmount'))
    if (amount <= 0) continue
    if (bookingsWithPayment.has(String(f(doc, 'booking')))) continue
    const invoiceNum = s(f(doc, 'invoiceNumber', 'invoiceNo', 'number', 'reference'), 'Invoice')
    const method = String(f(doc, 'transactionMethod') || 'CASH').toUpperCase()
    rows.push({
      id: doc._id,
      data: {
        date: d(f(doc, 'updatedAt', 'paidAt', 'issueDate', 'createdAt')),
        direction: 'CREDIT',
        amount,
        description: `Invoice ${invoiceNum} \u2014 Paid`,
        category: 'Invoice Payment',
        accountLabel: method === 'BANK_TRANSFER' ? 'Bank Transfer' : 'Cash',
        accountType: method === 'BANK_TRANSFER' ? 'BANK' : 'CASH',
        bookingId: f(doc, 'booking') ?? undefined,
        isReconciled: true,
      },
    })
  }
  return rows
}
