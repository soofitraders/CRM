export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import connectDB from '@/lib/db'
import Partner from '@/lib/models/Partner'
import { isObjectIdString } from '@/lib/utils/objectId'
import { updatePartnerSchema, readJson, zodMessage, zodFieldErrors } from '@/lib/validation/partner'
import { authorize, buildPaymentFilter, paymentTotals, findPartnerDuplicate, duplicateKeyResponse } from '@/lib/services/partnerService'
import { logger } from '@/lib/utils/performance'

// GET - one partner with total paid
export async function GET(_request: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise
  try {
    const auth = await authorize()
    if (auth.error) return auth.error
    if (!isObjectIdString(params.id)) {
      return NextResponse.json({ error: 'Invalid partner id' }, { status: 400 })
    }

    await connectDB()
    const partner = await Partner.findById(params.id).lean()
    if (!partner) return NextResponse.json({ error: 'Partner not found' }, { status: 404 })

    const totals = await paymentTotals(buildPaymentFilter({ partnerId: params.id }))
    return NextResponse.json({ partner: { ...partner, ...totals } })
  } catch (error: any) {
    logger.error('Error fetching partner:', error)
    return NextResponse.json({ error: error.message || 'Failed to fetch partner' }, { status: 500 })
  }
}

// PATCH - edit details or activate / deactivate
export async function PATCH(request: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise
  try {
    const auth = await authorize()
    if (auth.error) return auth.error
    if (!isObjectIdString(params.id)) {
      return NextResponse.json({ error: 'Invalid partner id' }, { status: 400 })
    }

    await connectDB()

    const parsed = updatePartnerSchema.safeParse(await readJson(request))
    if (!parsed.success) {
      return NextResponse.json({ error: zodMessage(parsed.error), fieldErrors: zodFieldErrors(parsed.error) }, { status: 400 })
    }

    const partner = await Partner.findById(params.id)
    if (!partner) return NextResponse.json({ error: 'Partner not found' }, { status: 404 })

    const duplicate = await findPartnerDuplicate({ name: parsed.data.name, email: parsed.data.email }, params.id)
    if (duplicate) {
      return NextResponse.json({ error: Object.values(duplicate).join('; '), fieldErrors: duplicate }, { status: 409 })
    }

    // Empty text clears an optional field
    const body = parsed.data as Record<string, any>
    for (const key of Object.keys(body)) {
      ;(partner as any)[key] = body[key] === undefined ? undefined : body[key]
    }
    await partner.save()

    return NextResponse.json({ partner })
  } catch (error: any) {
    const dup = duplicateKeyResponse(error)
    if (dup) return dup
    logger.error('Error updating partner:', error)
    return NextResponse.json({ error: error.message || 'Failed to update partner' }, { status: 500 })
  }
}
