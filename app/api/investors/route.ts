export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth/next'
import { clientErrorResponse, readJsonObject } from '@/lib/utils/apiErrors'
import { authOptions } from '@/lib/authOptions'
import connectDB from '@/lib/db'
import InvestorProfile from '@/lib/models/InvestorProfile'
import User from '@/lib/models/User'
import { hasRole } from '@/lib/auth'
import { getCurrentUser } from '@/lib/auth'
import { logger } from '@/lib/utils/performance'

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const viewer = await getCurrentUser()
    if (!viewer) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    await connectDB()

    // Who sees what:
    //  - SUPER_ADMIN / ADMIN / FINANCE: every investor, full details (incl. bank details)
    //  - MANAGER: names only (needed by the vehicle form), never bank details
    //  - INVESTOR: only their OWN profile
    //  - everyone else (sales agents, customers): nothing
    let filter: any = {}
    let projection = ''
    if (viewer.role === 'INVESTOR') {
      filter = { user: viewer._id }
    } else if (hasRole(viewer, ['SUPER_ADMIN', 'ADMIN', 'FINANCE'])) {
      // full access
    } else if (hasRole(viewer, ['MANAGER'])) {
      projection = '-bankAccountName -bankName -iban -swift -taxId -tradeLicenseNumber'
    } else {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const investors = await InvestorProfile.find(filter)
      .select(projection)
      .populate('user', 'name email phone')
      .sort({ createdAt: -1 })
      .lean()

    return NextResponse.json({ investors })
  } catch (error: any) {
    logger.error('Error fetching investors:', error)
    return NextResponse.json(
      { error: error.message || 'Failed to fetch investors' },
      { status: 500 }
    )
  }
}

// POST - Create new investor
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const user = await getCurrentUser()
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    // Only internal roles can create investors
    if (!hasRole(user, ['SUPER_ADMIN', 'ADMIN', 'FINANCE'])) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    await connectDB()

    const body = await readJsonObject(request)
    const {
      userId,
      type,
      companyName,
      tradeLicenseNumber,
      taxId,
      bankAccountName,
      bankName,
      iban,
      swift,
      payoutFrequency,
      commissionPercent,
    } = body

    // Optional commission % for this investor (empty = the 20% default)
    let commission: number | undefined
    if (commissionPercent !== undefined && commissionPercent !== null && commissionPercent !== '') {
      commission = Number(commissionPercent)
      if (!isFinite(commission) || commission < 0 || commission > 100) {
        return NextResponse.json({ error: 'Commission must be a number between 0 and 100' }, { status: 400 })
      }
    }

    // Validate required fields
    if (!userId) {
      return NextResponse.json(
        { error: 'User ID is required' },
        { status: 400 }
      )
    }

    // Check if user exists
    const userExists = await User.findById(userId)
    if (!userExists) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    // Check if investor profile already exists for this user
    const existingInvestor = await InvestorProfile.findOne({ user: userId })
    if (existingInvestor) {
      return NextResponse.json(
        { error: 'Investor profile already exists for this user' },
        { status: 400 }
      )
    }

    // Validate company name for COMPANY type
    if (type === 'COMPANY' && !companyName) {
      return NextResponse.json(
        { error: 'Company name is required for COMPANY type' },
        { status: 400 }
      )
    }

    // Create investor profile
    const investor = await InvestorProfile.create({
      user: userId,
      type,
      companyName: type === 'COMPANY' ? companyName : undefined,
      tradeLicenseNumber,
      taxId,
      bankAccountName,
      bankName,
      iban: iban?.toUpperCase(),
      swift: swift?.toUpperCase(),
      payoutFrequency: payoutFrequency || 'MONTHLY',
      ...(commission !== undefined ? { commissionPercent: commission } : {}),
    })

    await investor.populate('user', 'name email phone')

    return NextResponse.json({ investor }, { status: 201 })
  } catch (error: any) {
    const clientErr = clientErrorResponse(error)
    if (clientErr) return clientErr
    logger.error('Error creating investor:', error)
    return NextResponse.json(
      { error: error.message || 'Failed to create investor' },
      { status: 500 }
    )
  }
}


