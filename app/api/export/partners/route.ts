export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import { format as formatDate } from 'date-fns'
import connectDB from '@/lib/db'
import Partner from '@/lib/models/Partner'
import PartnerPayment from '@/lib/models/PartnerPayment'
import ExportLog from '@/lib/models/ExportLog'
import '@/lib/models/User'
import { isObjectIdString } from '@/lib/utils/objectId'
import { exportToCSV, exportToExcel, exportToPDF } from '@/lib/services/exportService'
import { authorize, buildPaymentFilter, paymentTotals, totalsByPartner } from '@/lib/services/partnerService'
import { PARTNER_METHOD_LABEL, PARTNER_PAYMENT_METHODS, round2 } from '@/lib/validation/partner'
import { logger } from '@/lib/utils/performance'

// payment dates are stored as noon UTC, so read the UTC day (never the server's local day)
const day = (d: any) => (d ? new Date(d).toISOString().slice(0, 10) : '')

/**
 * GET /api/export/partners?format=csv|excel|pdf
 *   - no partnerId: the partner list with total paid
 *   - partnerId=...: that partner's payment history (same filters as the history screen)
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authorize()
    if (auth.error) return auth.error

    await connectDB()

    const sp = request.nextUrl.searchParams
    const format = (sp.get('format') || 'csv').toLowerCase()
    if (!['csv', 'excel', 'pdf'].includes(format)) {
      return NextResponse.json({ error: 'Invalid format. Use csv, excel, or pdf' }, { status: 400 })
    }

    const partnerId = sp.get('partnerId')
    let title: string
    let rows: any[]
    let columns: { key: string; label: string }[]
    let filters: Record<string, any> = {}

    if (partnerId) {
      if (!isObjectIdString(partnerId)) {
        return NextResponse.json({ error: 'Invalid partner id' }, { status: 400 })
      }
      const partner: any = await Partner.findById(partnerId).lean()
      if (!partner) return NextResponse.json({ error: 'Partner not found' }, { status: 404 })

      const dateFrom = sp.get('dateFrom')
      const dateTo = sp.get('dateTo')
      const m = sp.get('method')
      const method = m && (PARTNER_PAYMENT_METHODS as readonly string[]).includes(m) ? m : null
      filters = { partnerId, dateFrom, dateTo, method }

      const filter = buildPaymentFilter({ partnerId, dateFrom, dateTo, method })
      const [payments, totals] = await Promise.all([
        PartnerPayment.find(filter).populate('createdBy', 'name').sort({ paymentDate: -1, createdAt: -1, _id: -1 }).lean(),
        paymentTotals(filter),
      ])

      rows = payments.map((p: any) => ({
        date: day(p.paymentDate),
        amount: round2(p.amount),
        method: PARTNER_METHOD_LABEL[p.method] || p.method,
        reference: p.reference || '',
        notes: p.notes || '',
        recordedBy: p.createdBy?.name || '',
      }))
      rows.push({
        date: 'TOTAL',
        amount: totals.totalPaid,
        method: '',
        reference: '',
        notes: `${totals.paymentCount} payment(s)`,
        recordedBy: '',
      })
      columns = [
        { key: 'date', label: 'Date' },
        { key: 'amount', label: 'Amount (AED)' },
        { key: 'method', label: 'Method' },
        { key: 'reference', label: 'Reference' },
        { key: 'notes', label: 'Notes' },
        { key: 'recordedBy', label: 'Recorded By' },
      ]
      const range = dateFrom || dateTo ? ` (${dateFrom || '…'} to ${dateTo || '…'})` : ''
      title = `Partner Payments - ${partner.name}${range}`
    } else {
      const [partners, totals] = await Promise.all([Partner.find({}).sort({ name: 1, _id: 1 }).lean(), totalsByPartner()])
      rows = partners.map((p: any) => {
        const t = totals.get(String(p._id))
        return {
          name: p.name,
          phone: p.phone || '',
          email: p.email || '',
          status: p.status,
          payments: t?.paymentCount ?? 0,
          totalPaid: t?.totalPaid ?? 0,
          lastPayment: day(t?.lastPaymentDate),
        }
      })
      rows.push({
        name: 'TOTAL',
        phone: '',
        email: '',
        status: '',
        payments: rows.reduce((s, r) => s + r.payments, 0),
        totalPaid: round2(rows.reduce((s, r) => s + r.totalPaid, 0)),
        lastPayment: '',
      })
      columns = [
        { key: 'name', label: 'Partner' },
        { key: 'phone', label: 'Phone' },
        { key: 'email', label: 'Email' },
        { key: 'status', label: 'Status' },
        { key: 'payments', label: 'Payments' },
        { key: 'totalPaid', label: 'Total Paid (AED)' },
        { key: 'lastPayment', label: 'Last Payment' },
      ]
      title = 'Partners Summary'
    }

    let buffer: Buffer
    let contentType: string
    let ext: string
    if (format === 'csv') {
      buffer = Buffer.from(exportToCSV(rows, columns as any), 'utf-8')
      contentType = 'text/csv; charset=utf-8'
      ext = 'csv'
    } else if (format === 'excel') {
      buffer = await exportToExcel(rows, columns as any)
      contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      ext = 'xlsx'
    } else {
      buffer = await exportToPDF(title, rows, columns as any, { fitToPage: true })
      contentType = 'application/pdf'
      ext = 'pdf'
    }

    try {
      await ExportLog.create({
        user: auth.user!._id,
        module: 'PARTNERS',
        format: format.toUpperCase() as 'CSV' | 'EXCEL' | 'PDF',
        filters,
        rowCount: Math.max(rows.length - 1, 0),
      })
    } catch (logError) {
      logger.error('Error creating export log:', logError)
    }

    const filename = `${partnerId ? 'partner_payments' : 'partners'}_${formatDate(new Date(), 'yyyy-MM-dd_HH-mm-ss')}.${ext}`
    return new NextResponse(buffer as any, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': buffer.length.toString(),
        'Cache-Control': 'no-cache',
      },
    })
  } catch (error: any) {
    logger.error('Error in partners export:', error)
    return NextResponse.json({ error: error.message || 'Failed to export partners' }, { status: 500 })
  }
}
