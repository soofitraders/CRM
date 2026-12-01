import mongoose from 'mongoose'
import { NextResponse } from 'next/server'
import connectDB from '@/lib/db'
import PartnerPayment from '@/lib/models/PartnerPayment'
import Partner from '@/lib/models/Partner'
import { getCurrentUser, hasRole } from '@/lib/auth'
import type { UserRole } from '@/lib/models/User'
import { round2 } from '@/lib/validation/partner'

export const PARTNER_ROLES: UserRole[] = ['SUPER_ADMIN', 'ADMIN', 'FINANCE']
/** Editing or deleting a recorded payment is limited to admins. */
export const PARTNER_EDIT_ROLES: UserRole[] = ['SUPER_ADMIN', 'ADMIN']

/** Signed-in, active user with one of the roles — or the error response to return. */
export async function authorize(roles: UserRole[] = PARTNER_ROLES) {
  const user = await getCurrentUser()
  if (!user) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  }
  if (!hasRole(user, roles)) {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  }
  return { user }
}

/** Maps a Mongo duplicate-key error (two requests racing past the app-level check) to the same 409 the check returns. */
export function duplicateKeyResponse(error: any) {
  if (error?.code !== 11000) return null
  const key = Object.keys(error.keyPattern || error.keyValue || {})[0]
  const fieldErrors: Record<string, string> =
    key === 'email'
      ? { email: 'A partner with this email already exists' }
      : { name: 'A partner with this name already exists' }
  return NextResponse.json({ error: Object.values(fieldErrors).join('; '), fieldErrors }, { status: 409 })
}

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export interface PaymentFilterInput {
  partnerId: string
  dateFrom?: string | null
  dateTo?: string | null
  method?: string | null
}

/** Mongo filter for one partner's live (not deleted) payments. */
export function buildPaymentFilter(input: PaymentFilterInput) {
  const filter: any = {
    partner: new mongoose.Types.ObjectId(input.partnerId),
    isDeleted: false,
  }
  const range: any = {}
  if (input.dateFrom) {
    const d = new Date(`${input.dateFrom.slice(0, 10)}T00:00:00.000Z`)
    if (!isNaN(d.getTime())) range.$gte = d
  }
  if (input.dateTo) {
    const d = new Date(`${input.dateTo.slice(0, 10)}T23:59:59.999Z`)
    if (!isNaN(d.getTime())) range.$lte = d
  }
  if (range.$gte || range.$lte) filter.paymentDate = range
  if (input.method) filter.method = input.method
  return filter
}

/** Total, count and per-method totals for a payment filter. */
export async function paymentTotals(filter: any) {
  await connectDB()
  const rows = await PartnerPayment.aggregate([
    { $match: filter },
    { $group: { _id: '$method', total: { $sum: '$amount' }, count: { $sum: 1 } } },
  ])
  const byMethod: Record<string, number> = {}
  let total = 0
  let count = 0
  for (const r of rows) {
    byMethod[r._id] = round2(r.total)
    total += r.total
    count += r.count
  }
  return { totalPaid: round2(total), paymentCount: count, byMethod }
}

/** Map of partnerId -> { totalPaid, paymentCount, lastPaymentDate } in a single query. */
export async function totalsByPartner() {
  await connectDB()
  const rows = await PartnerPayment.aggregate([
    { $match: { isDeleted: false } },
    {
      $group: {
        _id: '$partner',
        totalPaid: { $sum: '$amount' },
        paymentCount: { $sum: 1 },
        lastPaymentDate: { $max: '$paymentDate' },
      },
    },
  ])
  const map = new Map<string, { totalPaid: number; paymentCount: number; lastPaymentDate?: Date }>()
  for (const r of rows) {
    map.set(String(r._id), {
      totalPaid: round2(r.totalPaid),
      paymentCount: r.paymentCount,
      lastPaymentDate: r.lastPaymentDate,
    })
  }
  return map
}

/**
 * A partner's name and email must be unique (name compared without regard to capitals).
 * Returns { field: message } when something is already taken, or null when it is free.
 */
export async function findPartnerDuplicate(
  input: { name?: string; email?: string },
  excludeId?: string
): Promise<Record<string, string> | null> {
  await connectDB()
  const notSelf = excludeId ? { _id: { $ne: new mongoose.Types.ObjectId(excludeId) } } : {}
  const out: Record<string, string> = {}
  if (input.name) {
    const hit = await Partner.findOne({ ...notSelf, name: new RegExp(`^${escapeRegex(input.name)}$`, 'i') })
      .select('_id')
      .lean()
    if (hit) out.name = 'A partner with this name already exists'
  }
  if (input.email) {
    const hit = await Partner.findOne({ ...notSelf, email: input.email.toLowerCase() }).select('_id').lean()
    if (hit) out.email = 'A partner with this email already exists'
  }
  return Object.keys(out).length ? out : null
}
