export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/authOptions'
import { hasRole, getCurrentUser } from '@/lib/auth'
import { getFleetProfitability } from '@/lib/services/fleetProfitability'
import { parseFleetParams } from '@/lib/utils/fleetParams'
import { logger } from '@/lib/utils/performance'

// GET - vehicle-wise profitability for company and investor cars (finance roles only:
// it contains purchase prices and individual cost figures)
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

    const report = await getFleetProfitability(parsed.params)
    return NextResponse.json(report)
  } catch (error: any) {
    logger.error('Error building fleet profitability report:', error)
    return NextResponse.json({ error: error.message || 'Failed to build report' }, { status: 500 })
  }
}
