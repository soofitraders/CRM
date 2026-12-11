import { withAuth } from 'next-auth/middleware'
import { getToken } from 'next-auth/jwt'
import { NextResponse, type NextRequest } from 'next/server'
import { parseStrictDate } from '@/lib/utils/strictDate'
import { isApiAllowed, isPageAllowed, homePathFor } from '@/lib/security/roleAccess'

// Pages: must be signed in, active, and allowed to open the page for their role
const pageMiddleware = withAuth(
  function middleware(req) {
    const token = req.nextauth.token
    const path = req.nextUrl.pathname

    // Check if user is active
    if (token && token.status !== 'ACTIVE') {
      return NextResponse.redirect(new URL('/login?error=inactive', req.url))
    }

    const role = token?.role as string | undefined

    // Customers have no portal: never let one into the app (also covers old sessions)
    if (role === 'CUSTOMER') {
      return NextResponse.redirect(new URL('/login?error=denied', req.url))
    }

    // Investors only get their own screens
    if (role && !isPageAllowed(role, path)) {
      return NextResponse.redirect(new URL(homePathFor(role), req.url))
    }

    return NextResponse.next()
  },
  {
    callbacks: {
      authorized: ({ token, req }) => {
        // Allow access to login page without authentication
        if (req.nextUrl.pathname === '/login') {
          return true
        }
        // Check if user is authenticated and active for other routes
        return !!token && token.status === 'ACTIVE'
      },
    },
    pages: {
      signIn: '/login',
    },
  }
)

// Collections whose /api/<name>/<id> routes expect a 24-character database id.
// Sub-paths that are real static routes (not ids) are listed so they are left alone.
const ID_COLLECTIONS: Record<string, string[]> = {
  roles: [], 'expense-categories': [], investors: [], 'investor-payouts': ['preview'],
  vehicles: [], 'partner-payments': [], partners: [], salaries: [], bookings: [],
  users: ['me'], 'recurring-expenses': ['process', 'upcoming'], invoices: [], expenses: [],
  payments: [], customers: [],
}
function badIdSegment(path: string): string | null {
  const parts = path.split('/').filter(Boolean) // ['api', name, seg, ...]
  if (parts.length < 3 || parts[0] !== 'api') return null
  const statics = ID_COLLECTIONS[parts[1]]
  if (!statics || statics.includes(parts[2])) {
    // /api/users/me alone is not a route (only /api/users/me/preferences is)
    if (!(parts[1] === 'users' && parts[2] === 'me' && parts.length === 3)) return null
  }
  return /^[a-fA-F0-9]{24}$/.test(parts[2]) ? null : parts[2]
}

// Query-string checks shared by every API list/report: a bad value from the caller must
// answer 400 (or be corrected for paging), never crash with 500.
const ID_PARAMS = ['customer', 'booking', 'staffUser', 'userId', 'investorId', 'vehicleId', 'bookingId', 'customerId']
const DATE_PARAMS = ['dateFrom', 'dateTo', 'periodFrom', 'periodTo', 'from', 'to', 'dateAsOf']
const NUMBER_PARAMS = ['month', 'year']
function checkQuery(req: NextRequest): NextResponse | null {
  if (req.method !== 'GET') return null
  const url = req.nextUrl.clone()
  // a null character in any value crashes the database search
  for (const [k, v] of url.searchParams) {
    if (v.includes('\u0000')) return NextResponse.json({ error: `Invalid characters in ${k}` }, { status: 400 })
  }
  for (const k of NUMBER_PARAMS) {
    const v = url.searchParams.get(k)
    if (v && !/^\d{1,4}$/.test(v)) {
      return NextResponse.json({ error: `Invalid ${k}. Use a whole number` }, { status: 400 })
    }
  }
  const yr = url.searchParams.get('year')
  if (yr && (Number(yr) < 1970 || Number(yr) > 2100)) {
    return NextResponse.json({ error: 'Invalid year. Use a year between 1970 and 2100' }, { status: 400 })
  }
  const mo = url.searchParams.get('month')
  if (mo) {
    // salaries and investor payouts count months 1-12; the dashboard calendar counts 0-11
    const calendar = req.nextUrl.pathname.startsWith('/api/dashboard/calendar-events')
    const lo = calendar ? 0 : 1, hi = calendar ? 11 : 12
    if (Number(mo) < lo || Number(mo) > hi) {
      return NextResponse.json({ error: `Invalid month. Use a number from ${lo} to ${hi}` }, { status: 400 })
    }
  }
  for (const k of ID_PARAMS) {
    const v = url.searchParams.get(k)
    if (v && v !== 'all' && !/^[a-fA-F0-9]{24}$/.test(v)) {
      return NextResponse.json({ error: `Invalid ${k}` }, { status: 400 })
    }
  }
  for (const k of DATE_PARAMS) {
    const v = url.searchParams.get(k)
    if (v && !parseStrictDate(v)) {
      return NextResponse.json({ error: `Invalid ${k}. Use a real date such as 2026-11-30` }, { status: 400 })
    }
  }
  // paging: page and limit must be whole numbers of at least 1
  for (const k of ['page', 'limit']) {
    const v = url.searchParams.get(k)
    if (v !== null && v !== '' && !(/^\d+$/.test(v) && parseInt(v, 10) >= 1)) {
      return NextResponse.json({ error: `Invalid ${k}. Use a whole number of 1 or more` }, { status: 400 })
    }
  }
  return null
}

export default async function middleware(req: NextRequest, event: any) {
  const path = req.nextUrl.pathname

  // API: role gate for every endpoint. Not signed in -> let the route answer 401 itself.
  if (path.startsWith('/api/')) {
    if (path.startsWith('/api/auth')) return NextResponse.next()

    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET })
    if (!token) return NextResponse.next()

    if (token.status !== 'ACTIVE') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (!isApiAllowed(token.role as string | undefined, path)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
    if (badIdSegment(path)) {
      return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
    }
    return checkQuery(req) || NextResponse.next()
  }

  return (pageMiddleware as any)(req, event)
}

export const config = {
  matcher: [
    /*
     * Pages: everything except
     * - api (handled below)
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - login page
     * - public folder
     */
    '/((?!api|_next/static|_next/image|favicon.ico|login|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
    // API routes (role gate above)
    '/api/:path*',
  ],
}
