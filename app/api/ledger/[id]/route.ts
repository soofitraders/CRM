export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/authOptions'
import connectDB from '@/lib/db'
import { getCurrentUser, hasRole } from '@/lib/auth'
import LedgerEntry from '@/lib/models/LedgerEntry'
import Expense from '@/lib/models/Expense'
import { recomputeLedgerRunningBalances } from '@/lib/ledger/recomputeBalances'
import { ledgerVoidSchema, ledgerReconcileSchema } from '@/lib/validation/ledger'
import { invalidateFinancialCache } from '@/lib/cache/cacheUtils'

/** Rows typed in by hand through "Manual Entry". Only these can be voided. */
const MANUAL_MODELS = ['ManualExpense', 'ManualIncome']

/**
 * PATCH /api/ledger/:id
 *   { action: 'void', voidReason }          cancel a manual entry (kept for the record, out of every total)
 *   { action: 'reconcile', isReconciled }   mark an entry reviewed / not reviewed
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const user = await getCurrentUser()
    if (!user) return NextResponse.json({ error: 'User not found' }, { status: 401 })
    if (!hasRole(user, ['SUPER_ADMIN', 'ADMIN', 'FINANCE'])) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid entry id' }, { status: 400 })
    }

    await connectDB()

    const body = await request.json().catch(() => ({}))
    const entry: any = await LedgerEntry.findById(id)
    if (!entry) return NextResponse.json({ error: 'Ledger entry not found' }, { status: 404 })
    if (entry.isVoided) {
      return NextResponse.json({ error: 'This entry is already voided' }, { status: 400 })
    }

    if (body.action === 'reconcile') {
      const parsed = ledgerReconcileSchema.safeParse({ isReconciled: body.isReconciled })
      if (!parsed.success) return NextResponse.json({ error: 'isReconciled must be true or false' }, { status: 400 })
      entry.isReconciled = parsed.data.isReconciled
      entry.reconciledAt = parsed.data.isReconciled ? new Date() : undefined
      await entry.save()
      return NextResponse.json({ success: true, entry })
    }

    if (body.action === 'void') {
      const parsed = ledgerVoidSchema.safeParse({ voidReason: String(body.voidReason ?? '').trim() })
      if (!parsed.success) {
        return NextResponse.json({ error: 'Please give a reason (at least 3 characters)' }, { status: 400 })
      }
      if (!MANUAL_MODELS.includes(String(entry.referenceModel))) {
        return NextResponse.json(
          {
            error:
              'Only manual entries can be voided. Payments and paid invoices come from their own records and are rebuilt automatically.',
          },
          { status: 400 }
        )
      }

      entry.isVoided = true
      entry.voidReason = parsed.data.voidReason
      entry.voidedAt = new Date()
      entry.voidedBy = (user as any)._id
      await entry.save()

      // A manual debit also created an Expense: cancel that too, so the two never disagree
      if (entry.referenceModel === 'ManualExpense' && entry.referenceId) {
        await Expense.updateOne({ _id: entry.referenceId }, { $set: { isDeleted: true } })
        invalidateFinancialCache()
      }

      await recomputeLedgerRunningBalances()
      return NextResponse.json({ success: true, message: 'Entry voided. Totals and balance were recalculated.' })
    }

    return NextResponse.json({ error: 'Unknown action. Use "void" or "reconcile".' }, { status: 400 })
  } catch (error) {
    console.error('[PATCH /api/ledger/:id]', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 })
  }
}
