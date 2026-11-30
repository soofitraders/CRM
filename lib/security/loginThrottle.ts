/**
 * Login protection.
 *
 *  - Per account (stored in the database, survives restarts): after MAX_FAILED_ATTEMPTS wrong
 *    passwords the account is locked for LOCK_MINUTES. While locked, even the correct password
 *    is refused. A successful login resets the counter.
 *  - Unknown emails get the same treatment from an in-memory counter, so the message never
 *    reveals whether an account exists.
 *  - Per IP (in memory): too many failures from one address slows down guessing across many accounts.
 */

export const MAX_FAILED_ATTEMPTS = 5
export const LOCK_MINUTES = 15
export const IP_MAX_FAILURES = 30
export const IP_WINDOW_MINUTES = 15

export const LOCKED_MESSAGE = `Too many failed login attempts. Please try again in ${LOCK_MINUTES} minutes.`

type Bucket = { count: number; first: number; lockedUntil?: number }
const unknownEmails = new Map<string, Bucket>()
const ips = new Map<string, Bucket>()

const MIN = 60 * 1000

function prune(map: Map<string, Bucket>, now: number, windowMs: number) {
  if (map.size < 5000) return
  map.forEach((b, k) => {
    if ((b.lockedUntil ?? 0) < now && now - b.first > windowMs) map.delete(k)
  })
}

function isLocked(map: Map<string, Bucket>, key: string, now = Date.now()): boolean {
  const b = map.get(key)
  return !!b && !!b.lockedUntil && b.lockedUntil > now
}

function recordFailure(map: Map<string, Bucket>, key: string, max: number, windowMs: number, lockMs: number, now = Date.now()) {
  prune(map, now, windowMs)
  let b = map.get(key)
  if (!b || (!b.lockedUntil && now - b.first > windowMs) || (b.lockedUntil && b.lockedUntil <= now)) {
    b = { count: 0, first: now }
  }
  b.count += 1
  if (b.count >= max) b.lockedUntil = now + lockMs
  map.set(key, b)
}

/** Unknown-email counter (same threshold and lock time as a real account) */
export const unknownEmailThrottle = {
  isLocked: (email: string) => isLocked(unknownEmails, email),
  fail: (email: string) => recordFailure(unknownEmails, email, MAX_FAILED_ATTEMPTS, LOCK_MINUTES * MIN, LOCK_MINUTES * MIN),
  clear: (email: string) => { unknownEmails.delete(email) },
}

/** Per-IP counter */
export const ipThrottle = {
  // Without a usable address (local development) the IP rule is skipped, so one shared
  // "unknown" bucket can never lock everybody out.
  isLocked: (ip: string) => ip !== 'unknown' && isLocked(ips, ip),
  fail: (ip: string) => { if (ip !== 'unknown') recordFailure(ips, ip, IP_MAX_FAILURES, IP_WINDOW_MINUTES * MIN, IP_WINDOW_MINUTES * MIN) },
}

export function clientIp(req: any): string {
  const h = req?.headers
  const get = (n: string) => (typeof h?.get === 'function' ? h.get(n) : h?.[n])
  const fwd = get('x-forwarded-for')
  return (typeof fwd === 'string' && fwd.split(',')[0].trim()) || get('x-real-ip') || 'unknown'
}
