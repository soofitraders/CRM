export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import connectDB from '@/lib/db'
import Partner from '@/lib/models/Partner'
import { createPartnerSchema, readJson, zodMessage, zodFieldErrors } from '@/lib/validation/partner'
import { authorize, escapeRegex, totalsByPartner, findPartnerDuplicate, duplicateKeyResponse } from '@/lib/services/partnerService'
import { logger } from '@/lib/utils/performance'

// GET - list partners with total paid and last payment date
export async function GET(request: NextRequest) {
  try {
    const auth = await authorize()
    if (auth.error) return auth.error

    await connectDB()

    const sp = request.nextUrl.searchParams
    const filter: any = {}
    const status = sp.get('status')
    if (status === 'ACTIVE' || status === 'INACTIVE') filter.status = status
    const search = sp.get('search')?.trim()
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i')
      filter.$or = [{ name: rx }, { phone: rx }, { email: rx }]
    }

    // Same paging as the other lists: ?page=1&limit=10 -> { pagination: { page, limit, total, pages } }
    const page = Math.max(parseInt(sp.get('page') || '1') || 1, 1)
    const limit = Math.min(Math.max(parseInt(sp.get('limit') || '10') || 10, 1), 100)
    const skip = (page - 1) * limit

    const [partners, matching, totals] = await Promise.all([
      Partner.find(filter).sort({ name: 1, _id: 1 }).skip(skip).limit(limit).lean(),
      Partner.find(filter).select('_id').lean(), // every match, so the summary covers all pages
      totalsByPartner(),
    ])

    const rows = partners.map((p: any) => {
      const t = totals.get(String(p._id))
      return {
        ...p,
        totalPaid: t?.totalPaid ?? 0,
        paymentCount: t?.paymentCount ?? 0,
        lastPaymentDate: t?.lastPaymentDate ?? null,
      }
    })

    const total = matching.length
    return NextResponse.json({
      partners: rows,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
      // totals cover all matching partners, not only the current page
      summary: {
        totalPartners: total,
        totalPaid: matching.reduce((sum: number, m: any) => sum + (totals.get(String(m._id))?.totalPaid ?? 0), 0),
      },
    })
  } catch (error: any) {
    logger.error('Error fetching partners:', error)
    return NextResponse.json({ error: error.message || 'Failed to fetch partners' }, { status: 500 })
  }
}

// POST - add a partner
export async function POST(request: NextRequest) {
  try {
    const auth = await authorize()
    if (auth.error) return auth.error

    await connectDB()

    const parsed = createPartnerSchema.safeParse(await readJson(request))
    if (!parsed.success) {
      return NextResponse.json({ error: zodMessage(parsed.error), fieldErrors: zodFieldErrors(parsed.error) }, { status: 400 })
    }

    const duplicate = await findPartnerDuplicate(parsed.data)
    if (duplicate) {
      return NextResponse.json({ error: Object.values(duplicate).join('; '), fieldErrors: duplicate }, { status: 409 })
    }

    const partner = await Partner.create({
      ...parsed.data,
      status: 'ACTIVE',
      createdBy: auth.user!._id,
    })

    return NextResponse.json({ partner }, { status: 201 })
  } catch (error: any) {
    const dup = duplicateKeyResponse(error)
    if (dup) return dup
    logger.error('Error creating partner:', error)
    return NextResponse.json({ error: error.message || 'Failed to create partner' }, { status: 500 })
  }
}
