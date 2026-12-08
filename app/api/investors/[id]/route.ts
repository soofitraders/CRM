import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/authOptions'
import connectDB from '@/lib/db'
import InvestorProfile from '@/lib/models/InvestorProfile'
import User from '@/lib/models/User'
import InvestorPayout from '@/lib/models/InvestorPayout'
// Import Document model to ensure it's registered before populate
import Document from '@/lib/models/Document'
import { hasRole } from '@/lib/auth'
import { getCurrentUser } from '@/lib/auth'
import { logger } from '@/lib/utils/performance'

// Ensure models are registered by referencing them
// This ensures Mongoose knows about Document when populating
if (typeof Document !== 'undefined') {
  // Model is registered
}

// GET - Get investor by ID
export async function GET(
  request: NextRequest,
  { params: paramsPromise }: { params: Promise<{ id: string }> }
) {
  const params = await paramsPromise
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

    // Ensure Document model is registered before populate
    if (!Document) {
      throw new Error('Document model not available')
    }

    const investorQuery: any = InvestorProfile.findById(params.id)
      .populate('user', 'name email phone address')
      .populate('documents')
    // the commission % is only shown to the roles that manage investor money
    if (hasRole(viewer, ['SUPER_ADMIN', 'ADMIN', 'FINANCE'])) investorQuery.select('+commissionPercent')
    const investor: any = await investorQuery.lean()

    if (!investor) {
      return NextResponse.json({ error: 'Investor not found' }, { status: 404 })
    }

    // Investors may only open their OWN profile; staff need a finance/admin role.
    // (Same "not found" answer for someone else's profile, so ids can't be probed.)
    if (viewer.role === 'INVESTOR') {
      if (String(investor.user?._id ?? investor.user) !== String(viewer._id)) {
        return NextResponse.json({ error: 'Investor not found' }, { status: 404 })
      }
    } else if (!hasRole(viewer, ['SUPER_ADMIN', 'ADMIN', 'FINANCE'])) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    return NextResponse.json({ investor })
  } catch (error: any) {
    logger.error('Error fetching investor:', error)
    return NextResponse.json(
      { error: error.message || 'Failed to fetch investor' },
      { status: 500 }
    )
  }
}

// PUT - Update investor
export async function PUT(
  request: NextRequest,
  { params: paramsPromise }: { params: Promise<{ id: string }> }
) {
  const params = await paramsPromise
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const user = await getCurrentUser()
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    // Only internal roles can update investors
    if (!hasRole(user, ['SUPER_ADMIN', 'ADMIN', 'FINANCE'])) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    await connectDB()

    const investor = await InvestorProfile.findById(params.id)
    if (!investor) {
      return NextResponse.json({ error: 'Investor not found' }, { status: 404 })
    }

    const body = await request.json()
    const {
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

    // Update fields
    if (type !== undefined) investor.type = type
    if (companyName !== undefined) investor.companyName = companyName
    if (tradeLicenseNumber !== undefined) investor.tradeLicenseNumber = tradeLicenseNumber
    if (taxId !== undefined) investor.taxId = taxId
    if (bankAccountName !== undefined) investor.bankAccountName = bankAccountName
    if (bankName !== undefined) investor.bankName = bankName
    if (iban !== undefined) investor.iban = iban.toUpperCase()
    if (swift !== undefined) investor.swift = swift.toUpperCase()
    if (payoutFrequency !== undefined) investor.payoutFrequency = payoutFrequency
    if (commissionPercent !== undefined) {
      if (commissionPercent === null || commissionPercent === '') {
        investor.set('commissionPercent', undefined) // back to the 20% default
      } else {
        const pct = Number(commissionPercent)
        if (!isFinite(pct) || pct < 0 || pct > 100) {
          return NextResponse.json({ error: 'Commission must be a number between 0 and 100' }, { status: 400 })
        }
        investor.commissionPercent = pct
      }
    }

    // Validate company name for COMPANY type
    if (investor.type === 'COMPANY' && !investor.companyName) {
      return NextResponse.json(
        { error: 'Company name is required for COMPANY type' },
        { status: 400 }
      )
    }

    await investor.save()
    await investor.populate('user', 'name email phone')

    return NextResponse.json({ investor })
  } catch (error: any) {
    logger.error('Error updating investor:', error)
    return NextResponse.json(
      { error: error.message || 'Failed to update investor' },
      { status: 500 }
    )
  }
}

// DELETE - Delete investor
export async function DELETE(
  request: NextRequest,
  { params: paramsPromise }: { params: Promise<{ id: string }> }
) {
  const params = await paramsPromise
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const user = await getCurrentUser()
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    // Only SUPER_ADMIN can delete investors
    if (!hasRole(user, ['SUPER_ADMIN'])) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    await connectDB()

    if (!/^[0-9a-fA-F]{24}$/.test(params.id)) {
      return NextResponse.json({ error: 'Invalid investor id' }, { status: 400 })
    }

    const existing = await InvestorProfile.findById(params.id).select('_id').lean()
    if (!existing) {
      return NextResponse.json({ error: 'Investor not found' }, { status: 404 })
    }

    // Keep the paper trail: an investor with any payout (even cancelled) cannot be deleted
    const payoutCount = await InvestorPayout.countDocuments({ investor: params.id })
    if (payoutCount > 0) {
      return NextResponse.json(
        {
          error: `This investor has ${payoutCount} payout record(s) and cannot be deleted. Deactivate the investor's user account instead.`,
        },
        { status: 409 }
      )
    }

    await InvestorProfile.findByIdAndDelete(params.id)

    return NextResponse.json({ message: 'Investor deleted successfully' })
  } catch (error: any) {
    logger.error('Error deleting investor:', error)
    return NextResponse.json(
      { error: error.message || 'Failed to delete investor' },
      { status: 500 }
    )
  }
}

