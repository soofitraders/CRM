import { NextResponse } from 'next/server'

/**
 * Turn a caught error into a clear client error where the caller is at fault:
 *  - invalid / wrongly typed value (Mongoose CastError, Zod) -> 400
 *  - "... not found" thrown by a service                       -> 404
 * Returns null when it really is a server problem (caller then answers 500).
 */
export function clientErrorResponse(error: any): NextResponse | null {
  if (!error) return null
  if (error.name === 'ValidationError' && error.errors) {
    // Mongoose schema validation (e.g. an unreadable date) is the caller's mistake
    const msg = Object.values(error.errors).map((e: any) => e.message).join('; ')
    return NextResponse.json({ error: msg || 'Validation error' }, { status: 400 })
  }
  if (error.name === 'ZodError' || error.name === 'CastError') {
    const msg =
      error.name === 'CastError'
        ? `Invalid ${error.path || 'value'}`
        : (error.issues || error.errors || [])
            .map((i: any) => `${(i.path || []).join('.') || 'value'}: ${i.message}`)
            .join('; ') || 'Validation error'
    return NextResponse.json({ error: msg }, { status: 400 })
  }
  if (typeof error.message === 'string') {
    if (/^Cast to ObjectId failed/.test(error.message) || /Failed to fetch .*: Cast to ObjectId/.test(error.message)) {
      return NextResponse.json({ error: 'Invalid id in request' }, { status: 400 })
    }
    if (/not found$/i.test(error.message.trim())) {
      return NextResponse.json({ error: error.message }, { status: 404 })
    }
  }
  return null
}

/**
 * Read a JSON request body as a plain object. A body of null, a list, plain text or broken
 * JSON becomes {} so the route's normal "field is required" checks answer 400 instead of
 * crashing with "Cannot destructure property ... of null".
 */
export async function readJsonObject(request: Request): Promise<any> {
  try {
    const body = await request.json()
    return body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  } catch {
    return {}
  }
}
