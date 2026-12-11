export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth/next'
import { clientErrorResponse } from '@/lib/utils/apiErrors'
import { authOptions } from '@/lib/authOptions'
import mongoose from 'mongoose'
import connectDB from '@/lib/db'
import Booking from '@/lib/models/Booking'
import Vehicle from '@/lib/models/Vehicle'
// Import CustomerProfile to ensure it's registered with Mongoose before populate
import CustomerProfile from '@/lib/models/CustomerProfile'
import User from '@/lib/models/User'
import { createBookingSchema, bookingQuerySchema } from '@/lib/validation/booking'
import { hasRole } from '@/lib/auth'
import { UserRole } from '@/lib/models/User'
import { jsonResponse } from '@/lib/utils/apiResponse'
import { cacheQuery } from '@/lib/cache/cacheUtils'
import { CacheKeys } from '@/lib/cache/cacheKeys'
import { invalidateBookingCache, invalidateDashboardCache } from '@/lib/cache/cacheUtils'
import { logger } from '@/lib/utils/performance'
import { escapeRegex } from '@/lib/utils/escapeRegex'
import { isObjectIdString } from '@/lib/utils/objectId'
import { calculateBookingAmounts } from '@/lib/utils/bookingPricing'
import { CREATE_STATUSES, startsBeforeToday, statusLabel, PAST_START_MESSAGE } from '@/lib/utils/bookingRules'
import {
  BLOCKING_STATUSES,
  findConflictingBooking,
  hasOlderConflict,
  conflictMessage,
} from '@/lib/services/bookingAvailability'

// Ensure models are registered by accessing them
// This ensures Mongoose knows about these models when populating
if (typeof CustomerProfile !== 'undefined') {
  // Model is registered
}
if (typeof Vehicle !== 'undefined') {
  // Vehicle model is registered
}

// GET - List bookings with filters
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    await connectDB()

    // Ensure models are registered before populate
    // This is critical in Next.js to prevent "Schema hasn't been registered" errors
    if (!CustomerProfile) {
      throw new Error('CustomerProfile model not available')
    }
    if (!Vehicle) {
      throw new Error('Vehicle model not available')
    }
    
    // Explicitly ensure Vehicle model is registered with Mongoose
    // Access the model to trigger registration if it hasn't been registered yet
    // This prevents errors during hot reload in development
    if (!mongoose.models.Vehicle) {
      // Re-import to ensure Vehicle model is registered
      const VehicleModule = await import('@/lib/models/Vehicle')
      // Access the default export to trigger model registration
      if (VehicleModule.default) {
        // Model registration triggered
      }
    }

    const searchParams = request.nextUrl.searchParams
    const query = bookingQuerySchema.parse({
      status: searchParams.get('status') || undefined,
      dateFrom: searchParams.get('dateFrom') || undefined,
      dateTo: searchParams.get('dateTo') || undefined,
      search: searchParams.get('search') || undefined,
      page: searchParams.get('page') || '1',
      limit: searchParams.get('limit') || '10',
    })

    const filter: any = {}

    // Support customer filter
    const customerId = searchParams.get('customer')
    if (customerId) {
      filter.customer = customerId
    }

    if (query.status) {
      filter.status = query.status
    }

    if (query.dateFrom || query.dateTo) {
      filter.startDateTime = {}
      if (query.dateFrom) {
        filter.startDateTime.$gte = new Date(query.dateFrom)
      }
      if (query.dateTo) {
        filter.startDateTime.$lte = new Date(query.dateTo)
      }
    }

    if (query.search) {
      const rx = escapeRegex(query.search)
      const or: any[] = [{ notes: { $regex: rx, $options: 'i' } }]
      // customer name / email
      const users = await User.find({ $or: [{ name: { $regex: rx, $options: 'i' } }, { email: { $regex: rx, $options: 'i' } }] }).select('_id').lean()
      if (users.length) {
        const profiles = await CustomerProfile.find({ user: { $in: users.map((u: any) => u._id) } }).select('_id').lean()
        if (profiles.length) or.push({ customer: { $in: profiles.map((c: any) => c._id) } })
      }
      // vehicle plate / brand / model
      const vehicles = await Vehicle.find({ $or: [
        { plateNumber: { $regex: rx, $options: 'i' } },
        { brand: { $regex: rx, $options: 'i' } },
        { model: { $regex: rx, $options: 'i' } },
      ] }).select('_id').lean()
      if (vehicles.length) or.push({ vehicle: { $in: vehicles.map((v: any) => v._id) } })
      // booking number = the last characters of the id shown in the list (#9BF502)
      const hex = query.search.replace(/^#/, '')
      if (/^[a-fA-F0-9]{4,24}$/.test(hex)) {
        const ids = await Booking.aggregate([
          { $addFields: { idStr: { $toString: '$_id' } } },
          { $match: { idStr: { $regex: hex.toLowerCase() + '$' } } },
          { $project: { _id: 1 } },
        ])
        if (ids.length) or.push({ _id: { $in: ids.map((b: any) => b._id) } })
      }
      filter.$or = or
    }

    const skip = (query.page - 1) * query.limit
    
    // Create cache key from filters
    const cacheKey = CacheKeys.bookings(JSON.stringify({ filter, page: query.page, limit: query.limit }))
    
    // Use cache for GET requests
    const result = await cacheQuery(
      cacheKey,
      async () => {
        // Execute queries in parallel
        const [bookings, total] = await Promise.all([
          Booking.find(filter)
            .populate({
              path: 'vehicle',
              select: 'plateNumber brand model',
            })
            .populate({
              path: 'customer',
              select: 'user',
              populate: {
                path: 'user',
                select: 'name email',
              },
            })
            .populate('bookedBy', 'name email')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(query.limit)
            .lean()
            .exec(),
          Booking.countDocuments(filter),
        ])

        return {
          bookings,
          pagination: {
            page: query.page,
            limit: query.limit,
            total,
            pages: Math.ceil(total / query.limit),
          },
        }
      },
      60 // Cache for 1 minute
    )

    const response = jsonResponse(result, 200, { cache: 0 }) // No cache for real-time updates
    response.headers.set('Cache-Control', 'no-cache, no-store, must-revalidate')
    response.headers.set('Pragma', 'no-cache')
    response.headers.set('Expires', '0')
    return response
  } catch (error: any) {
    const clientErr = clientErrorResponse(error)
    if (clientErr) return clientErr
    logger.error('Error fetching bookings:', error)
    return NextResponse.json(
      { error: error.message || 'Failed to fetch bookings' },
      { status: 500 }
    )
  }
}

// POST - Create booking
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    await connectDB()

    // Check permissions - use getCurrentUser which is optimized
    const { getCurrentUser } = await import('@/lib/auth')
    const user = await getCurrentUser()
    if (!user || !hasRole(user, ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'SALES_AGENT'])) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const body = await request.json()
    const data = createBookingSchema.parse(body)

    // A new booking starts as Pending or Confirmed (check-out / check-in / cancel
    // only make sense later, one step at a time)
    if (data.status && !CREATE_STATUSES.includes(data.status as any)) {
      return NextResponse.json(
        { error: `A new booking can only be created as Pending or Confirmed (not ${statusLabel(data.status)}).` },
        { status: 400 }
      )
    }

    // Starting in the past is almost always a typo. Earlier today is fine;
    // only an Admin can deliberately enter an older date (e.g. recording a past rental).
    if (startsBeforeToday(data.startDateTime) && !hasRole(user, ['SUPER_ADMIN', 'ADMIN'])) {
      return NextResponse.json({ error: PAST_START_MESSAGE }, { status: 400 })
    }

    // Calculate total amount (base rate is per day/week/month; units come from the dates)
    const amounts = calculateBookingAmounts({
      rentalType: data.rentalType,
      baseRate: data.baseRate,
      discounts: data.discounts,
      taxPercent: data.taxPercent,
      startDateTime: data.startDateTime,
      endDateTime: data.endDateTime,
    })
    if (data.discounts > amounts.rentalAmount) {
      return NextResponse.json(
        { error: `Discount (AED ${data.discounts}) cannot be more than the rental amount (AED ${amounts.rentalAmount})` },
        { status: 400 }
      )
    }
    const taxAmount = amounts.taxAmount
    const totalAmount = amounts.totalAmount

    const bookingStatus = data.status || 'PENDING'

    // The customer and the car must be real records (otherwise the booking would show blank names)
    if (!isObjectIdString(data.customer)) {
      return NextResponse.json({ error: 'Invalid customer id' }, { status: 400 })
    }
    if (!isObjectIdString(data.vehicle)) {
      return NextResponse.json({ error: 'Invalid vehicle id' }, { status: 400 })
    }
    if (!(await CustomerProfile.exists({ _id: data.customer }))) {
      return NextResponse.json({ error: 'Customer not found' }, { status: 404 })
    }

    // The car must exist and must not already be booked for these dates
    const carForBooking = await Vehicle.findById(data.vehicle).select('plateNumber brand model').lean()
    if (!carForBooking) {
      return NextResponse.json({ error: 'Vehicle not found' }, { status: 404 })
    }
    const carLabel = `${(carForBooking as any).plateNumber} (${(carForBooking as any).brand} ${(carForBooking as any).model})`
    if (BLOCKING_STATUSES.includes(bookingStatus as any)) {
      const clash = await findConflictingBooking({
        vehicleId: data.vehicle,
        startDateTime: data.startDateTime,
        endDateTime: data.endDateTime,
      })
      if (clash) {
        return NextResponse.json({ error: conflictMessage(carLabel, clash), conflictingBookingId: String(clash._id) }, { status: 409 })
      }
    }

    const booking = new Booking({
      vehicle: data.vehicle,
      customer: data.customer,
      bookedBy: user._id,
      startDateTime: new Date(data.startDateTime),
      endDateTime: data.endDateTime ? new Date(data.endDateTime) : undefined,
      pickupBranch: data.pickupBranch,
      dropoffBranch: data.dropoffBranch,
      rentalType: data.rentalType,
      baseRate: data.baseRate,
      discounts: data.discounts,
      taxPercent: data.taxPercent,
      taxes: taxAmount,
      totalAmount,
      depositAmount: data.depositAmount,
      depositStatus: 'HELD',
      paymentStatus: 'UNPAID',
      notes: data.notes,
      status: bookingStatus,
      mileageAtBooking: (body as any).mileageAtBooking,
    })

    await booking.save()

    // Two requests can pass the check above at the same instant. The booking that
    // was created first keeps the car; the later one is removed again.
    if (BLOCKING_STATUSES.includes(bookingStatus as any) && (await hasOlderConflict(booking))) {
      await Booking.deleteOne({ _id: booking._id })
      const clash = await findConflictingBooking({
        vehicleId: data.vehicle,
        startDateTime: data.startDateTime,
        endDateTime: data.endDateTime,
        excludeBookingId: String(booking._id),
      })
      return NextResponse.json(
        { error: clash ? conflictMessage(carLabel, clash) : `${carLabel} was just booked by someone else for these dates.` },
        { status: 409 }
      )
    }

    // Invalidate related caches
    invalidateBookingCache(
      (booking._id as any)?.toString(),
      (booking.customer as any)?.toString(),
      (booking.vehicle as any)?.toString()
    )
    // Invalidate vehicle cache since availability depends on bookings
    const { invalidateVehicleCache } = await import('@/lib/cache/cacheUtils')
    invalidateVehicleCache((booking.vehicle as any)?.toString())
    invalidateDashboardCache()

    // Log activity
    try {
      const { logActivity } = await import('@/lib/services/activityLogService')
      await logActivity({
        activityType: 'BOOKING_CREATED',
        module: 'BOOKINGS',
        action: 'CREATE',
        description: `Created booking for ${data.rentalType} rental`,
        entityType: 'Booking',
        entityId: (booking._id as any)?.toString(),
        userId: user._id.toString(),
        metadata: {
          branchId: data.pickupBranch,
        },
      })
    } catch (logError) {
      logger.error('Error logging activity:', logError)
      // Don't fail booking creation if logging fails
    }

    // Update vehicle mileage if provided
    if ((body as any).mileageAtBooking !== undefined && (body as any).mileageAtBooking !== null) {
      try {
        const { updateVehicleMileage } = await import('@/lib/services/mileageTrackingService')
        await updateVehicleMileage(
          data.vehicle,
          (body as any).mileageAtBooking,
          user._id.toString(),
          'BOOKING',
          (booking._id as any)?.toString(),
          undefined,
          'Mileage updated during booking creation'
        )
      } catch (mileageError: any) {
        logger.error('Error updating vehicle mileage:', mileageError)
        // Don't fail booking creation if mileage update fails
      }
    }

    // Auto-create invoice when booking is created with CONFIRMED status
    if (bookingStatus === 'CONFIRMED') {
      try {
        const { createInvoiceFromBooking } = await import('@/lib/services/invoiceService')
        await createInvoiceFromBooking((booking._id as any)?.toString())
      } catch (error: any) {
        // Log error but don't fail the booking creation if invoice creation fails
        // (invoice might already exist or there might be a temporary issue)
        logger.error('Error auto-creating invoice:', error.message)
      }
    }

    const populatedBooking = await Booking.findById((booking._id as any))
      .populate('vehicle', 'plateNumber brand model')
      .populate('customer')
      .populate('bookedBy', 'name email')
      .lean()

    return NextResponse.json({ booking: populatedBooking }, { status: 201 })
  } catch (error: any) {
    if (error.name === 'ZodError') {
      // Show the first problem in plain words (e.g. "The deposit cannot be more than the total")
      const first = error.issues?.[0] || error.errors?.[0]
      return NextResponse.json(
        { error: first?.message || 'Validation error', details: error.errors ?? error.issues },
        { status: 400 }
      )
    }
    logger.error('Error creating booking:', error)
    return NextResponse.json(
      { error: error.message || 'Failed to create booking' },
      { status: 500 }
    )
  }
}

