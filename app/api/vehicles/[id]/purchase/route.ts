export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/authOptions'
import { hasRole, getCurrentUser } from '@/lib/auth'
import connectDB from '@/lib/db'
import Vehicle from '@/lib/models/Vehicle'
import { isObjectIdString } from '@/lib/utils/objectId'
import { logger } from '@/lib/utils/performance'

// PATCH - set (or clear) a vehicle's purchase price / date. Finance roles only, because the
// purchase price is not shown to Manager or Sales Agent anywhere.
export async function PATCH(request: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const user = await getCurrentUser()
    if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 })
    if (!hasRole(user, ['SUPER_ADMIN', 'ADMIN', 'FINANCE'])) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
    if (!isObjectIdString(params.id)) return NextResponse.json({ error: 'Invalid vehicle id' }, { status: 400 })

    let body: any
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'The request body must be JSON, e.g. {"purchasePrice": 50000}' }, { status: 400 })
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'The request body must be a JSON object' }, { status: 400 })
    }
    const { purchasePrice, purchaseDate } = body
    const $set: any = {}
    const $unset: any = {}

    if (purchasePrice !== undefined) {
      if (purchasePrice === null || purchasePrice === '') $unset.purchasePrice = ''
      else {
        if (typeof purchasePrice !== 'number' && typeof purchasePrice !== 'string') {
          return NextResponse.json({ error: 'Purchase price must be a number of 0 or more' }, { status: 400 })
        }
        const n = Number(purchasePrice)
        if (!isFinite(n) || n < 0) return NextResponse.json({ error: 'Purchase price must be a number of 0 or more' }, { status: 400 })
        $set.purchasePrice = n
      }
    }
    if (purchaseDate !== undefined) {
      if (purchaseDate === null || purchaseDate === '') $unset.purchaseDate = ''
      else {
        const d = new Date(purchaseDate)
        if (isNaN(d.getTime())) return NextResponse.json({ error: 'Invalid purchase date' }, { status: 400 })
        $set.purchaseDate = d
      }
    }
    const update: any = {}
    if (Object.keys($set).length) update.$set = $set
    if (Object.keys($unset).length) update.$unset = $unset
    if (!Object.keys(update).length) return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })

    await connectDB()
    const vehicle: any = await Vehicle.findByIdAndUpdate(params.id, update, { new: true, runValidators: true })
      .select('+purchasePrice +purchaseDate plateNumber')
      .lean()
    if (!vehicle) return NextResponse.json({ error: 'Vehicle not found' }, { status: 404 })

    return NextResponse.json({
      vehicle: { _id: String(vehicle._id), plateNumber: vehicle.plateNumber, purchasePrice: vehicle.purchasePrice ?? null, purchaseDate: vehicle.purchaseDate ?? null },
    })
  } catch (error: any) {
    logger.error('Error updating vehicle purchase price:', error)
    return NextResponse.json({ error: error.message || 'Failed to update purchase price' }, { status: 500 })
  }
}
