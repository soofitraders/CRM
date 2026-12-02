import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/authOptions'
import connectDB from '@/lib/db'
import Invoice from '@/lib/models/Invoice'
// Ensure models are registered before populate() on nested refs
import CustomerProfile from '@/lib/models/CustomerProfile'
import Vehicle from '@/lib/models/Vehicle'
import User from '@/lib/models/User'
import { updateInvoiceStatusSchema } from '@/lib/validation/invoice'
import { getCurrentUser, hasRole } from '@/lib/auth'
import { logger } from '@/lib/utils/performance'

// Touch model imports so bundlers keep them and Mongoose registers schemas.
void CustomerProfile
void Vehicle
void User

// GET - Get single invoice
export async function GET(
  request: NextRequest,
  { params: paramsPromise }: { params: Promise<{ id: string }> }
) {
  const params = await paramsPromise
  try {
    logger.log('[API] Invoice GET request for ID:', params.id)
    const session = await getServerSession(authOptions)
    if (!session?.user) {
      logger.log('[API] Invoice: Unauthorized - no session')
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    logger.log('[API] Invoice: Connecting to database...')
    await connectDB()
    logger.log('[API] Invoice: Database connected')

    let invoice
    try {
      logger.log('[API] Invoice: Querying database...')
      invoice = await Invoice.findById(params.id)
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
        .exec()
      
      logger.log('[API] Invoice: Query completed, invoice found:', !!invoice)
    } catch (queryError: any) {
      logger.error('[API] Invoice: Database query error:', queryError)
      logger.error('[API] Invoice: Error name:', queryError.name)
      logger.error('[API] Invoice: Error message:', queryError.message)
      logger.error('[API] Invoice: Error stack:', queryError.stack)
      
      // Try to get invoice without populate as fallback
      try {
        logger.log('[API] Invoice: Attempting fallback query without populate')
        invoice = await Invoice.findById(params.id).lean().exec()
        logger.log('[API] Invoice: Fallback query successful')
      } catch (fallbackError: any) {
        logger.error('[API] Invoice: Fallback query also failed:', fallbackError)
        return NextResponse.json(
          { 
            error: 'Failed to fetch invoice', 
            details: process.env.NODE_ENV === 'development' ? queryError.message : undefined 
          },
          { status: 500 }
        )
      }
    }

    if (!invoice) {
      logger.log('[API] Invoice: Invoice not found for ID:', params.id)
      return NextResponse.json({ error: 'Invoice not found' }, { status: 404 })
    }

    logger.log('[API] Invoice: Successfully fetched invoice:', invoice._id)
    return NextResponse.json({ invoice })
  } catch (error: any) {
    logger.error('[API] Invoice: Top-level error:', error)
    logger.error('[API] Invoice: Error name:', error.name)
    logger.error('[API] Invoice: Error message:', error.message)
    logger.error('[API] Invoice: Error stack:', error.stack)
    return NextResponse.json(
      { 
        error: error.message || 'Failed to fetch invoice',
        details: process.env.NODE_ENV === 'development' ? error.stack : undefined
      },
      { status: 500 }
    )
  }
}

// PATCH - Update invoice status (FINANCE or SUPER_ADMIN only)
export async function PATCH(
  request: NextRequest,
  { params: paramsPromise }: { params: Promise<{ id: string }> }
) {
  const params = await paramsPromise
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

    // Check permissions - FINANCE, ADMIN, and SUPER_ADMIN can update invoices
    if (!hasRole(user, ['FINANCE', 'ADMIN', 'SUPER_ADMIN'])) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const invoice = await Invoice.findById(params.id)
    if (!invoice) {
      return NextResponse.json({ error: 'Invoice not found' }, { status: 404 })
    }

    const body = await request.json()
    const data = updateInvoiceStatusSchema.parse(body)

    // Prevent updating VOID invoices
    if (invoice.status === 'VOID') {
      return NextResponse.json(
        { error: `Invoice is already ${invoice.status} and cannot be updated` },
        { status: 400 }
      )
    }

    // Update status if provided
    const oldStatus = invoice.status
    if (data.status !== undefined) {
      // Prevent status changes if already PAID
      if (invoice.status === 'PAID') {
        return NextResponse.json(
          { error: 'PAID invoices cannot have their status changed' },
          { status: 400 }
        )
      }
      // Only allow updating to PAID or VOID
      if (data.status !== 'PAID' && data.status !== 'VOID') {
        return NextResponse.json(
          { error: 'Invalid status. Only PAID or VOID are allowed' },
          { status: 400 }
        )
      }
      invoice.status = data.status
    }

    // Update transaction method if provided (allowed even when PAID, blocked when VOID above)
    if (data.transactionMethod !== undefined) {
      await Invoice.collection.updateOne(
        { _id: invoice._id as any },
        {
          $set: {
            transactionMethod: data.transactionMethod,
            updatedAt: new Date(),
          },
        }
      )
    }

    // Update items if provided
    if (data.items !== undefined) {
      // Prevent modifying financial line items once PAID
      if (invoice.status === 'PAID') {
        return NextResponse.json(
          { error: 'PAID invoices cannot have their items modified' },
          { status: 400 }
        )
      }
      // Calculate subtotal from all items (including deposits as negative amounts)
      const subtotal = data.items.reduce((sum, item) => sum + item.amount, 0)
      
      // Use provided taxAmount if available, otherwise calculate it
      let taxAmount: number
      if (data.taxAmount !== undefined) {
        // Use the explicitly provided tax amount
        taxAmount = Math.max(0, data.taxAmount)
      } else {
        // Calculate taxable amount for VAT
        // VAT applies to: rental + fines + other charges - discounts
        // VAT does NOT apply to: deposits (which are payments/credits)
        // Separate items into taxable (positive or discount) and non-taxable (deposits)
        const taxableItems = data.items.filter(item => {
          const label = item.label.toLowerCase()
          // Deposits are non-taxable (they're payments, not charges)
          return !label.includes('deposit')
        })
        const taxableSubtotal = taxableItems.reduce((sum, item) => sum + item.amount, 0)
        
        // Get VAT rate from settings
        const Settings = (await import('@/lib/models/Settings')).default
        const settings = await Settings.findOne().lean()
        const vatRate = settings?.defaultTaxPercent || 5
        
        // Calculate VAT on taxable amount (ensure non-negative)
        taxAmount = Math.max(0, (taxableSubtotal * vatRate) / 100)
      }
      
      // Total = subtotal (all items including deposits) + VAT
      const total = subtotal + taxAmount
      
      // Identify fines in the new items (items with positive amounts that are fines)
      const fineItems = data.items.filter(item => {
        const label = item.label.toLowerCase()
        return item.amount > 0 && (
          label.includes('fine') ||
          label.includes('penalty') ||
          label.includes('government') ||
          label.includes('traffic') ||
          label.includes('salik') ||
          label.includes('toll')
        )
      })
      
      // Get existing invoice items to compare
      const existingItems = invoice.items || []
      const existingFineLabels = new Set(
        existingItems
          .filter((item: any) => {
            const label = item.label.toLowerCase()
            return item.amount > 0 && (
              label.includes('fine') ||
              label.includes('penalty') ||
              label.includes('government') ||
              label.includes('traffic') ||
              label.includes('salik') ||
              label.includes('toll')
            )
          })
          .map((item: any) => item.label)
      )
      
      // Create expense records for new fines
      if (fineItems.length > 0) {
        try {
          const Expense = (await import('@/lib/models/Expense')).default
          const ExpenseCategory = (await import('@/lib/models/ExpenseCategory')).default
          
          // Ensure default categories exist
          await ExpenseCategory.ensureDefaultCategories()
          
          // Find or create FINES category
          let finesCategory = await ExpenseCategory.findOne({ code: 'FINES' }).lean()
          if (!finesCategory) {
            await ExpenseCategory.create({
              code: 'FINES',
              name: 'Fines & Government Fees',
              type: 'COGS',
              isActive: true,
            })
            finesCategory = await ExpenseCategory.findOne({ code: 'FINES' }).lean()
          }
          
          // Get booking details for branch
          const booking = await (await import('@/lib/models/Booking')).default
            .findById(invoice.booking)
            .select('pickupBranch vehicle')
            .lean()
          
          // Create expense for each new fine
          if (finesCategory) {
            for (const fineItem of fineItems) {
              // Only create expense if this fine wasn't in the existing items
              if (!existingFineLabels.has(fineItem.label)) {
                const exp = await Expense.create({
                  category: finesCategory._id,
                  description: `Fine - ${fineItem.label} - Invoice ${invoice.invoiceNumber}`,
                  amount: fineItem.amount,
                  currency: 'AED',
                  dateIncurred: invoice.issueDate || new Date(),
                  branchId: booking?.pickupBranch,
                  vehicle: (booking as any)?.vehicle,
                  createdBy: user._id,
                })
              }
            }
          }
        } catch (expenseError: any) {
          // Log error but don't fail invoice update
          logger.error('Error creating expense for fines:', expenseError)
        }
      }
      
      // Update invoice using direct MongoDB update to bypass Mongoose validation
      // that might block negative amounts for fines/discounts
      await Invoice.collection.updateOne(
        { _id: invoice._id as any },
        {
          $set: {
            items: data.items,
            subtotal: Math.max(0, subtotal), // Ensure non-negative
            taxAmount,
            total: Math.max(0, total), // Ensure non-negative
            updatedAt: new Date(),
          },
        }
      )
    } else if (data.taxAmount !== undefined) {
      if (invoice.status === 'PAID') {
        return NextResponse.json(
          { error: 'PAID invoices cannot have their tax modified' },
          { status: 400 }
        )
      }
      // Update only tax amount if provided without items
      const subtotal = invoice.subtotal || 0
      const taxAmount = Math.max(0, data.taxAmount)
      const total = subtotal + taxAmount
      
      await Invoice.collection.updateOne(
        { _id: invoice._id as any },
        {
          $set: {
            taxAmount,
            total: Math.max(0, total),
            updatedAt: new Date(),
          },
        }
      )
    } else {
      await invoice.save()
    }

    // Marking an invoice PAID must also record the payment, mark the booking as
    // paid and add the ledger credit straight away. If that fails, put the invoice
    // back so it is never left "Paid" without a payment behind it.
    if (oldStatus !== 'PAID' && invoice.status === 'PAID') {
      try {
        const { recordInvoicePayment } = await import('@/lib/services/invoicePaymentService')
        await recordInvoicePayment(invoice, user._id.toString())
      } catch (paymentError: any) {
        logger.error('Error recording invoice payment:', paymentError)
        // recordInvoicePayment already undid whatever THIS request created. If a payment
        // exists anyway (a simultaneous click recorded it), the invoice really is paid.
        if (!paymentError?.paymentExists) {
          await Invoice.collection.updateOne(
            { _id: invoice._id as any },
            { $set: { status: oldStatus, updatedAt: new Date() } }
          )
          return NextResponse.json(
            { error: `Could not record the payment, so the invoice was left as ${oldStatus}. Please try again.` },
            { status: 500 }
          )
        }
      }
    }

    // Fetch the updated invoice with populated relations
    const updatedInvoice = await Invoice.findById(invoice._id as any)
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

    // Log activity and audit for status changes
    try {
      const { logActivity } = await import('@/lib/services/activityLogService')
      const { logAudit } = await import('@/lib/services/auditLogService')

      if (oldStatus !== invoice.status) {
        await logActivity({
          activityType: invoice.status === 'PAID' ? 'INVOICE_PAID' : 'INVOICE_UPDATED',
          module: 'INVOICES',
          action: 'UPDATE',
          description: `Invoice ${invoice.invoiceNumber} status changed from ${oldStatus} to ${invoice.status}`,
          entityType: 'Invoice',
          entityId: (invoice._id as any)?.toString(),
          changes: [
            { field: 'status', oldValue: oldStatus, newValue: invoice.status },
          ],
          userId: user._id.toString(),
        })

        // Log audit for financial transactions
        if (invoice.status === 'PAID') {
          await logAudit({
            auditType: 'INVOICE_PAID',
            severity: 'HIGH',
            title: 'Invoice Paid',
            description: `Invoice ${invoice.invoiceNumber} was marked as paid`,
            entityType: 'Invoice',
            entityId: (invoice._id as any)?.toString(),
            financialAmount: invoice.total,
            currency: 'AED',
            beforeState: { status: oldStatus },
            afterState: { status: invoice.status },
            metadata: {
              invoiceNumber: invoice.invoiceNumber,
            },
            userId: user._id.toString(),
          })
        }
      }
    } catch (logError) {
      logger.error('Error logging invoice activity:', logError)
      // Don't fail invoice update if logging fails
    }

    return NextResponse.json({ invoice: updatedInvoice })
  } catch (error: any) {
    if (error.name === 'ZodError') {
      return NextResponse.json(
        { error: 'Validation error', details: error.errors },
        { status: 400 }
      )
    }
    logger.error('Error updating invoice:', error)
    return NextResponse.json(
      { error: error.message || 'Failed to update invoice' },
      { status: 500 }
    )
  }
}

// DELETE - Delete single invoice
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

    await connectDB()

    const user = await getCurrentUser()
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    // Check permissions - Only ADMIN and SUPER_ADMIN can delete invoices
    if (!hasRole(user, ['ADMIN', 'SUPER_ADMIN'])) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const invoice = await Invoice.findById(params.id)
    if (!invoice) {
      return NextResponse.json({ error: 'Invoice not found' }, { status: 404 })
    }

    // Prevent deletion of PAID or VOID invoices
    if (invoice.status === 'PAID' || invoice.status === 'VOID') {
      return NextResponse.json(
        {
          error: `Cannot delete invoice with ${invoice.status} status. PAID and VOID invoices are protected for audit and compliance purposes.`,
        },
        { status: 400 }
      )
    }

    const invoiceNumber = invoice.invoiceNumber
    const invoiceId = String(invoice._id)

    // Delete the invoice
    await Invoice.deleteOne({ _id: invoice._id })

    // Log activity and audit
    try {
      const { logActivity } = await import('@/lib/services/activityLogService')
      const { logAudit } = await import('@/lib/services/auditLogService')

      await logActivity({
        activityType: 'INVOICE_DELETED',
        module: 'INVOICES',
        action: 'DELETE',
        description: `Deleted invoice ${invoiceNumber}`,
        entityType: 'Invoice',
        entityId: invoiceId,
        changes: [{ field: 'status', oldValue: invoice.status, newValue: 'DELETED' }],
        userId: user._id.toString(),
      })

      await logAudit({
        auditType: 'INVOICE_DELETED',
        severity: 'HIGH',
        title: 'Invoice Deletion',
        description: `User ${user.email} deleted invoice ${invoiceNumber}`,
        entityType: 'Invoice',
        entityId: invoiceId,
        beforeState: { status: invoice.status, invoiceNumber },
        afterState: { status: 'DELETED' },
        metadata: {
          invoiceNumber,
        },
        userId: user._id.toString(),
      })
    } catch (logError) {
      logger.error('Error logging invoice deletion:', logError)
      // Don't fail deletion if logging fails
    }

    // Invalidate cache
    const { invalidateFinancialCache } = await import('@/lib/cache/cacheUtils')
    invalidateFinancialCache()

    return NextResponse.json({
      message: 'Invoice deleted successfully',
    })
  } catch (error: any) {
    logger.error('Error deleting invoice:', error)
    return NextResponse.json(
      { error: error.message || 'Failed to delete invoice' },
      { status: 500 }
    )
  }
}

