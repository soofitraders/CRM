export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/authOptions'
import { hasRole, getCurrentUser } from '@/lib/auth'
import connectDB from '@/lib/db'
import InvestorPayout from '@/lib/models/InvestorPayout'
import { getFleetProfitability } from '@/lib/services/fleetProfitability'
import { parseFleetParams } from '@/lib/utils/fleetParams'
import { logger } from '@/lib/utils/performance'

// GET - one investor's financial statement: each car, the totals and the payouts
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const user = await getCurrentUser()
    if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 })
    if (!hasRole(user, ['SUPER_ADMIN', 'ADMIN', 'FINANCE'])) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const parsed = parseFleetParams(request.nextUrl.searchParams)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    if (!parsed.params.investorId) return NextResponse.json({ error: 'investorId is required' }, { status: 400 })

    const report = await getFleetProfitability(parsed.params)
    const statement = report.investors[0] || null

    await connectDB()
    const payouts: any[] = await InvestorPayout.find({ investor: parsed.params.investorId, status: { $ne: 'CANCELLED' } })
      .select('periodFrom periodTo status totals createdAt')
      .sort({ periodTo: -1 })
      .lean()

    return NextResponse.json({
      investor: statement,
      vehicles: report.rows,
      totals: report.investor,
      payouts: payouts.map((p) => ({
        id: String(p._id), periodFrom: p.periodFrom, periodTo: p.periodTo, status: p.status,
        revenue: p.totals?.totalRevenue ?? 0, commission: p.totals?.commissionAmount ?? 0, netPayout: p.totals?.netPayout ?? 0,
      })),
      meta: report.meta,
    })
  } catch (error: any) {
    logger.error('Error building investor statement:', error)
    return NextResponse.json({ error: error.message || 'Failed to build statement' }, { status: 500 })
  }
}
