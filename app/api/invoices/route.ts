export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import { readJsonObject } from '@/lib/utils/apiErrors'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/authOptions'
import connectDB from '@/lib/db'
import Invoice from '@/lib/models/Invoice'
// The invoice list populates booking -> customer -> user. Import the models so they are registered
// even on a cold server (otherwise populate fails and Booking # / Customer show N/A).
import '@/lib/models/Booking'
import '@/lib/models/CustomerProfile'
import '@/lib/models/User'
import { invoiceQuerySchema, createInvoiceSchema, createInvoiceFromBookingSchema } from '@/lib/validation/invoice'
import { getCurrentUser, hasRole } from '@/lib/auth'
import { createInvoiceFromBooking, createCustomInvoice } from '@/lib/services/invoiceService'
import { jsonResponse } from '@/lib/utils/apiResponse'
import { cacheQuery } from '@/lib/cache/cacheUtils'
import { CacheKeys } from '@/lib/cache/cacheKeys'
import { invalidateFinancialCache } from '@/lib/cache/cacheUtils'
import { logger } from '@/lib/utils/performance'
import { escapeRegex } from '@/lib/utils/escapeRegex'
import CustomerProfile from '@/lib/models/CustomerProfile'
import User from '@/lib/models/User'
import Booking from '@/lib/models/Booking'

// GET - List invoices with filters
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    await connectDB()

    const searchParams = request.nextUrl.searchParams
    const query = invoiceQuerySchema.parse({
      status: searchParams.get('status') || undefined,
      dateFrom: searchParams.get('dateFrom') || undefined,
      dateTo: searchParams.get('dateTo') || undefined,
      search: searchParams.get('search') || undefined,
      page: searchParams.get('page') || '1',
      limit: searchParams.get('limit') || '10',
    })

    const filter: any = {}

    // Support booking filter
    const bookingId = searchParams.get('booking')
    if (bookingId) {
      filter.booking = bookingId
    }

    if (query.status) {
      filter.status = query.status
    }

    if (query.dateFrom || query.dateTo) {
      filter.issueDate = {}
      if (query.dateFrom) {
        filter.issueDate.$gte = new Date(query.dateFrom)
      }
      if (query.dateTo) {
        filter.issueDate.$lte = new Date(query.dateTo)
      }
    }

    if (query.search) {
      const rx = escapeRegex(query.search)
      filter.$or = [{ invoiceNumber: { $regex: rx, $options: 'i' } }]
      // also match the customer's name / email through the booking
      const users = await User.find({ $or: [{ name: { $regex: rx, $options: 'i' } }, { email: { $regex: rx, $options: 'i' } }] }).select('_id').lean()
      if (users.length) {
        const profiles = await CustomerProfile.find({ user: { $in: users.map((u: any) => u._id) } }).select('_id').lean()
        const bookingIds = profiles.length ? await Booking.find({ customer: { $in: profiles.map((c: any) => c._id) } }).select('_id').lean() : []
        if (bookingIds.length) filter.$or.push({ booking: { $in: bookingIds.map((b: any) => b._id) } })
      }
    }

    const skip = (query.page - 1) * query.limit
    
    // Create cache key
    const cacheKey = CacheKeys.invoices(JSON.stringify({ filter, page: query.page, limit: query.limit }))
    
    // Use cache for GET requests
    const result = await cacheQuery(
      cacheKey,
      async () => {
        // Execute queries in parallel
        const [invoices, total] = await Promise.all([
          Invoice.find(filter)
            .populate({
              path: 'booking',
              select: '_id',
              populate: {
                path: 'customer',
                select: 'user',
                populate: {
                  path: 'user',
                  select: 'name email',
                },
              },
            })
            .sort({ issueDate: -1 })
            .skip(skip)
            .limit(query.limit)
            .lean()
            .exec()
            .catch(() => {
              // Fallback without populate
              return Invoice.find(filter)
                .sort({ issueDate: -1 })
                .skip(skip)
                .limit(query.limit)
                .lean()
                .exec()
            }),
          Invoice.countDocuments(filter),
        ])

        return { invoices, total }
      },
      60 // Cache for 1 minute
    )

    const { invoices, total } = result

    // Format customer info - handle cases where populate might have failed
    const invoicesWithCustomer = invoices.map((invoice: any) => {
      // Check if booking was populated (populated objects have properties, ObjectIds don't)
      if (invoice.booking && typeof invoice.booking === 'object' && invoice.booking._id && invoice.booking.customer) {
        // Booking is populated, check for customer
        if (invoice.booking.customer?.user) {
          invoice.customer = {
            name: invoice.booking.customer.user.name,
            email: invoice.booking.customer.user.email,
          }
        } else {
          // Booking exists but customer/user not populated
          invoice.customer = null
        }
      } else {
        // Booking not populated (might be ObjectId or null)
        invoice.customer = null
      }
      return invoice
    })

    return jsonResponse({
      invoices: invoicesWithCustomer,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        pages: Math.ceil(total / query.limit),
      },
    }, 200, { cache: 60 })
  } catch (error: any) {
    logger.error('[API] Invoices: Top-level error caught:', error)
    
    if (error.name === 'ZodError') {
      return NextResponse.json(
        { error: 'Validation error', details: error.errors },
        { status: 400 }
      )
    }
    
    return NextResponse.json(
      { 
        error: error.message || 'Failed to fetch invoices',
        details: process.env.NODE_ENV === 'development' ? error.stack : undefined
      },
      { status: 500 }
    )
  }
}

// POST - Create invoice
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    await connectDB()

    const user = await getCurrentUser()
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    // Check permissions - Only FINANCE, ADMIN, and SUPER_ADMIN can create invoices
    if (!hasRole(user, ['FINANCE', 'ADMIN', 'SUPER_ADMIN'])) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const body = await readJsonObject(request)

    // Check if it's a simple "create from booking" request or a custom invoice
    let invoice
    if (body.items) {
      // Custom invoice creation
      const data = createInvoiceSchema.parse(body)
      invoice = await createCustomInvoice({
        bookingId: data.booking,
        transactionMethod: data.transactionMethod,
        items: data.items,
        issueDate: data.issueDate ? new Date(data.issueDate) : undefined,
        dueDate: data.dueDate ? new Date(data.dueDate) : undefined,
        taxPercent: data.taxPercent,
        createdBy: user._id.toString(),
      })
    } else {
      // Create invoice from booking (auto-generate items from booking)
      const data = createInvoiceFromBookingSchema.parse(body)
      invoice = await createInvoiceFromBooking(data.booking)
    }

    // Invalidate cache
    invalidateFinancialCache()

    const populatedInvoice = await Invoice.findById(invoice._id)
      .populate({
        path: 'booking',
        populate: [
          {
            path: 'vehicle',
            select: 'plateNumber brand model year',
          },
          {
            path: 'customer',
            select: 'user',
            populate: {
              path: 'user',
              select: 'name email phone',
            },
          },
        ],
      })
      .lean()

    return NextResponse.json({ invoice: populatedInvoice }, { status: 201 })
  } catch (error: any) {
    if (error.name === 'ZodError') {
      return NextResponse.json(
        { error: 'Validation error', details: error.errors },
        { status: 400 }
      )
    }
    if (error.name === 'ValidationError') {
      // Mongoose validation error
      const errors: any = {}
      if (error.errors) {
        Object.keys(error.errors).forEach((key) => {
          errors[key] = error.errors[key].message
        })
      }
      return NextResponse.json(
        { error: 'Invoice validation failed', details: errors },
        { status: 400 }
      )
    }
    if (/already exists/i.test(error.message || '')) {
      return NextResponse.json({ error: error.message }, { status: 409 })
    }
    if (/not found/i.test(error.message || '')) {
      return NextResponse.json({ error: error.message }, { status: 404 })
    }
    logger.error('Error creating invoice:', error)
    return NextResponse.json(
      { error: error.message || 'Failed to create invoice' },
      { status: 500 }
    )
  }
}

// DELETE - Bulk delete invoices
export async function DELETE(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    await connectDB()

    const user = await getCurrentUser()
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    // Check permissions - Only ADMIN and SUPER_ADMIN can delete invoices
    if (!hasRole(user, ['ADMIN', 'SUPER_ADMIN'])) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const body = await request.json()
    const { invoiceIds } = body

    if (!Array.isArray(invoiceIds) || invoiceIds.length === 0) {
      return NextResponse.json(
        { error: 'Invalid request. invoiceIds must be a non-empty array' },
        { status: 400 }
      )
    }

    // Validate all IDs are valid MongoDB ObjectIds
    const validIds = invoiceIds.filter((id: string) => {
      try {
        return typeof id === 'string' && id.length === 24
      } catch {
        return false
      }
    })

    if (validIds.length === 0) {
      return NextResponse.json(
        { error: 'No valid invoice IDs provided' },
        { status: 400 }
      )
    }

    // Find invoices to delete and check if any are PAID or VOID
    const invoicesToDelete = await Invoice.find({
      _id: { $in: validIds },
    }).select('_id invoiceNumber status').lean()

    if (invoicesToDelete.length === 0) {
      return NextResponse.json(
        { error: 'No invoices found to delete' },
        { status: 404 }
      )
    }

    // Prevent deletion of PAID or VOID invoices
    const protectedInvoices = invoicesToDelete.filter(
      (inv: any) => inv.status === 'PAID' || inv.status === 'VOID'
    )

    if (protectedInvoices.length > 0) {
      return NextResponse.json(
        {
          error: 'Cannot delete invoices with PAID or VOID status',
          protectedInvoices: protectedInvoices.map((inv: any) => ({
            id: inv._id,
            invoiceNumber: inv.invoiceNumber,
            status: inv.status,
          })),
        },
        { status: 400 }
      )
    }

    // Delete invoices
    const deleteResult = await Invoice.deleteMany({
      _id: { $in: validIds },
      status: { $nin: ['PAID', 'VOID'] }, // Extra safety check
    })

    // Log activity and audit
    try {
      const { logActivity } = await import('@/lib/services/activityLogService')
      const { logAudit } = await import('@/lib/services/auditLogService')

      await logActivity({
        activityType: 'BULK_DELETE',
        module: 'INVOICES',
        action: 'DELETE',
        description: `Bulk deleted ${deleteResult.deletedCount} invoice(s)`,
        entityType: 'Invoice',
        entityId: validIds.join(','),
        changes: [{ field: 'status', oldValue: 'EXISTS', newValue: 'DELETED' }],
        userId: user._id.toString(),
      })

      await logAudit({
        auditType: 'BULK_DELETE',
        severity: 'HIGH',
        title: 'Bulk Invoice Deletion',
        description: `User ${user.email} bulk deleted ${deleteResult.deletedCount} invoice(s)`,
        entityType: 'Invoice',
        entityId: validIds.join(','),
        beforeState: { count: invoicesToDelete.length },
        afterState: { count: 0 },
        metadata: {
          deletedCount: deleteResult.deletedCount,
          invoiceIds: validIds,
        },
        userId: user._id.toString(),
      })
    } catch (logError) {
      logger.error('Error logging bulk delete activity:', logError)
      // Don't fail deletion if logging fails
    }

    // Invalidate cache
    invalidateFinancialCache()

    return NextResponse.json({
      message: `Successfully deleted ${deleteResult.deletedCount} invoice(s)`,
      deletedCount: deleteResult.deletedCount,
    })
  } catch (error: any) {
    logger.error('Error bulk deleting invoices:', error)
    return NextResponse.json(
      { error: error.message || 'Failed to delete invoices' },
      { status: 500 }
    )
  }
}

