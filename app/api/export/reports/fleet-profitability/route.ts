export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/authOptions'
import { hasRole, getCurrentUser } from '@/lib/auth'
import { exportToCSV, exportToExcel, exportToPDF } from '@/lib/services/exportService'
import { getFleetProfitability } from '@/lib/services/fleetProfitability'
import { parseFleetParams } from '@/lib/utils/fleetParams'
import ExportLog from '@/lib/models/ExportLog'
import { format as formatDate } from 'date-fns'
import { logger } from '@/lib/utils/performance'

type Col = { key: string; label: string }

const COMPANY_COLS: Col[] = [
  { key: 'vehicle', label: 'Vehicle' }, { key: 'purchaseCost', label: 'Purchase Cost' }, { key: 'revenue', label: 'Revenue (ex VAT)' },
  { key: 'vatCollected', label: 'VAT Collected' }, { key: 'maintenance', label: 'Maintenance' }, { key: 'taxesFees', label: 'Taxes & Fees' },
  { key: 'otherExpenses', label: 'Other Expenses' }, { key: 'totalExpenses', label: 'Total Expenses' }, { key: 'netProfit', label: 'Net Profit' },
  { key: 'recovered', label: 'Recovered %' },
]
const INVESTOR_COLS: Col[] = [
  { key: 'vehicle', label: 'Vehicle' }, { key: 'investor', label: 'Investor' }, { key: 'commissionPercent', label: 'Commission %' },
  { key: 'purchaseCost', label: 'Investment' }, { key: 'revenue', label: 'Revenue (ex VAT)' }, { key: 'vatCollected', label: 'VAT Collected' },
  { key: 'totalExpenses', label: 'Total Expenses' }, { key: 'commission', label: 'Company Commission' }, { key: 'investorShare', label: 'Investor Share' },
  { key: 'charged', label: 'Expenses Charged To Investor' }, { key: 'investorNet', label: 'Investor Net Profit' }, { key: 'companyProfit', label: 'Company Profit' },
  { key: 'recovered', label: 'Recovered %' },
]
const INVESTORS_COLS: Col[] = [
  { key: 'name', label: 'Investor' }, { key: 'commissionPercent', label: 'Commission %' }, { key: 'vehicles', label: 'Vehicles' },
  { key: 'investment', label: 'Investment' }, { key: 'revenue', label: 'Revenue (ex VAT)' }, { key: 'totalExpenses', label: 'Total Expenses' },
  { key: 'commission', label: 'Company Commission' }, { key: 'investorShare', label: 'Investor Share' }, { key: 'charged', label: 'Expenses Charged To Investor' },
  { key: 'investorNet', label: 'Investor Net Profit' }, { key: 'companyProfit', label: 'Company Profit' }, { key: 'payoutsPaid', label: 'Payouts Paid' },
  { key: 'balance', label: 'Balance' },
]

const car = (r: any) => `${r.plateNumber} ${r.brand} ${r.model}`.trim()
const money = (n: number | null | undefined) => (n == null ? 'not entered' : n)
// A TOTAL of purchase prices: "not entered" when no car has a price (same as the screen), not 0
const investedTotal = (t: { purchaseCost: number; purchaseMissing: number; vehicles: number }) =>
  t.vehicles > 0 && t.purchaseMissing >= t.vehicles ? 'not entered' : t.purchaseCost

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const user = await getCurrentUser()
    if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 })
    if (!hasRole(user, ['SUPER_ADMIN', 'ADMIN', 'FINANCE'])) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

    const sp = request.nextUrl.searchParams
    const fmt = sp.get('format') || 'csv'
    if (!['csv', 'excel', 'pdf'].includes(fmt)) return NextResponse.json({ error: 'Invalid format. Use csv, excel, or pdf' }, { status: 400 })
    const view = sp.get('view') || 'company'
    if (!['company', 'investor-vehicles', 'investors', 'statement'].includes(view)) return NextResponse.json({ error: 'Invalid view' }, { status: 400 })

    const parsed = parseFleetParams(sp)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const params = parsed.params
    if (view === 'company') params.ownership = 'COMPANY'
    if (view === 'investor-vehicles' || view === 'statement') params.ownership = 'INVESTOR'
    if (view === 'statement' && !params.investorId) return NextResponse.json({ error: 'investorId is required for a statement' }, { status: 400 })

    const report = await getFleetProfitability(params)
    let title = 'Company Vehicles - Profitability'
    let columns: Col[] = COMPANY_COLS
    let data: Record<string, any>[] = []

    if (view === 'company') {
      data = report.rows.map((r) => ({ vehicle: car(r), purchaseCost: money(r.purchaseCost), revenue: r.revenue, vatCollected: r.vatCollected, maintenance: r.maintenance, taxesFees: r.taxesFees, otherExpenses: r.otherExpenses, totalExpenses: r.totalExpenses, netProfit: r.operatingProfit, recovered: r.recoveredPercent ?? '—' }))
      const t = report.company
      data.push({ vehicle: 'TOTAL', purchaseCost: investedTotal(t), revenue: t.revenue, vatCollected: t.vatCollected, maintenance: t.maintenance, taxesFees: t.taxesFees, otherExpenses: t.otherExpenses, totalExpenses: t.totalExpenses, netProfit: t.operatingProfit, recovered: '' })
    } else if (view === 'investor-vehicles' || view === 'statement') {
      title = view === 'statement' ? `Investor Statement - ${report.investors[0]?.name || ''}` : 'Investor Vehicles - Profitability'
      columns = INVESTOR_COLS
      data = report.rows.map((r) => ({ vehicle: car(r), investor: r.investorName || '', commissionPercent: r.commissionPercent ?? '', purchaseCost: money(r.purchaseCost), revenue: r.revenue, vatCollected: r.vatCollected, totalExpenses: r.totalExpenses, commission: r.commission, investorShare: r.investorShare, charged: r.expensesChargedToInvestor, investorNet: r.investorNetProfit, companyProfit: r.companyProfit, recovered: r.recoveredPercent ?? '—' }))
      const t = report.investor
      data.push({ vehicle: 'TOTAL', investor: '', commissionPercent: '', purchaseCost: investedTotal(t), revenue: t.revenue, vatCollected: t.vatCollected, totalExpenses: t.totalExpenses, commission: t.commission, investorShare: t.investorShare, charged: t.expensesChargedToInvestor, investorNet: t.investorNetProfit, companyProfit: t.companyProfit, recovered: '' })
    } else {
      title = 'Investor-wise Financial Summary'
      columns = INVESTORS_COLS
      data = report.investors.map((i) => ({ name: i.name, commissionPercent: i.commissionPercent, vehicles: i.vehicles, investment: i.vehicles > 0 && i.investmentMissing >= i.vehicles ? 'not entered' : i.investment, revenue: i.revenue, totalExpenses: i.totalExpenses, commission: i.commission, investorShare: i.investorShare, charged: i.expensesChargedToInvestor, investorNet: i.investorNetProfit, companyProfit: i.companyProfit, payoutsPaid: i.payoutsPaid, balance: i.balance }))
      // TOTAL row (sums of the rows above)
      const sum = (f: (i: (typeof report.investors)[number]) => number) => Math.round(report.investors.reduce((a, i) => a + f(i), 0) * 100) / 100
      const totalVehicles = report.investors.reduce((a, i) => a + i.vehicles, 0)
      const totalMissing = report.investors.reduce((a, i) => a + i.investmentMissing, 0)
      data.push({
        name: 'TOTAL', commissionPercent: '', vehicles: totalVehicles,
        investment: totalVehicles > 0 && totalMissing >= totalVehicles ? 'not entered' : sum((i) => i.investment),
        revenue: sum((i) => i.revenue), totalExpenses: sum((i) => i.totalExpenses), commission: sum((i) => i.commission),
        investorShare: sum((i) => i.investorShare), charged: sum((i) => i.expensesChargedToInvestor),
        investorNet: sum((i) => i.investorNetProfit), companyProfit: sum((i) => i.companyProfit),
        payoutsPaid: sum((i) => i.payoutsPaid), balance: sum((i) => i.balance),
      })
    }

    const cols = columns as any
    let buffer: Buffer, contentType: string, ext: string
    if (fmt === 'csv') { buffer = Buffer.from(exportToCSV(data as any, cols), 'utf-8'); contentType = 'text/csv; charset=utf-8'; ext = 'csv' }
    else if (fmt === 'excel') { buffer = await exportToExcel(data as any, cols, { numericCells: true }); contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'; ext = 'xlsx' }
    else { buffer = await exportToPDF(title, data as any, cols, { fitToPage: true }); contentType = 'application/pdf'; ext = 'pdf' }

    try {
      await ExportLog.create({
        user: user._id, module: 'FLEET_PROFITABILITY', format: fmt.toUpperCase() as 'CSV' | 'EXCEL' | 'PDF',
        filters: { view, dateFrom: sp.get('dateFrom'), dateTo: sp.get('dateTo'), vehicleId: sp.get('vehicleId'), investorId: sp.get('investorId') },
        rowCount: data.length,
      })
    } catch (logError: any) {
      logger.error('Error creating export log:', logError)
    }

    return new NextResponse(buffer as any, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename="fleet-${view}_${formatDate(new Date(), 'yyyy-MM-dd_HH-mm-ss')}.${ext}"`,
        'Content-Length': buffer.length.toString(),
        'Cache-Control': 'no-cache',
      },
    })
  } catch (error: any) {
    logger.error('Error exporting fleet profitability:', error)
    return NextResponse.json({ error: error.message || 'Failed to export' }, { status: 500 })
  }
}
