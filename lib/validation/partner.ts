import { z } from 'zod'

export const PARTNER_PAYMENT_METHODS = ['CASH', 'BANK_TRANSFER', 'CHEQUE', 'OTHER'] as const
export type PartnerPaymentMethodValue = (typeof PARTNER_PAYMENT_METHODS)[number]

export const PARTNER_METHOD_LABEL: Record<string, string> = {
  CASH: 'Cash',
  BANK_TRANSFER: 'Bank Transfer',
  CHEQUE: 'Cheque',
  OTHER: 'Other',
}

/* ───────────── shared field rules (used by the forms AND the API) ───────────── */

/** Empty text counts as "not entered" for optional fields. */
const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v)

// Letters (any language), spaces and  . ' ’ - & ( )  - must start with a letter, so "234432" is not a name.
// (built with RegExp(): this project's TS target is older than the /u flag)
const NAME_RE = new RegExp("^[\\p{L}\\p{M}][\\p{L}\\p{M}\\s.'’&()-]*$", 'u')
const PHONE_RE = /^\+?[\d\s().-]+$/
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/
const REFERENCE_RE = /^[A-Za-z0-9][A-Za-z0-9\s._#/-]*$/

const nameField = z
  .string({ error: 'Name is required' })
  .trim()
  .min(1, 'Name is required')
  .min(2, 'Name must be at least 2 characters')
  .max(100, 'Name must be 100 characters or less')
  .regex(NAME_RE, "Name can only contain letters, spaces and . ' - & ( )")
  .transform((v) => v.replace(/\s+/g, ' '))

const phoneField = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .max(25, 'Phone number is too long')
    .refine((v) => PHONE_RE.test(v) && !v.slice(1).includes('+'), 'Phone can only contain digits, spaces and + - ( ) .')
    .refine((v) => {
      const digits = v.replace(/\D/g, '').length
      return digits >= 7 && digits <= 15
    }, 'Enter a valid phone number with 7 to 15 digits, e.g. +971 50 123 4567')
    .optional()
)

const emailField = z.preprocess(
  emptyToUndefined,
  z.string().trim().max(254, 'Email is too long').regex(EMAIL_RE, 'Enter a valid email address, e.g. name@example.com').optional()
)

const addressField = z.preprocess(emptyToUndefined, z.string().trim().max(200, 'Address must be 200 characters or less').optional())
const partnerNotesField = z.preprocess(emptyToUndefined, z.string().trim().max(500, 'Notes must be 500 characters or less').optional())

const ymd = (d: Date) => d.toISOString().slice(0, 10)

const amountField = z.preprocess(
  (v) => (typeof v === 'string' ? v.trim() : v),
  z
    .number({ error: (issue) => (issue.input === undefined ? 'Amount is required' : 'Enter a valid amount') })
    .refine((v) => Number.isFinite(v), 'Enter a valid amount')
    .refine((v) => v > 0, 'Amount must be greater than 0')
    .refine((v) => v <= 0 || v >= 0.01, 'Amount must be at least 0.01')
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Amount can have at most 2 decimal places')
    .refine((v) => v <= 10_000_000, 'Amount cannot be more than 10,000,000')
)
// The form sends the amount as text ("2400"); turn it into a number first.
const amountFromInput = z.preprocess(
  (v) => (typeof v === 'string' ? (v.trim() === '' ? undefined : Number(v)) : v),
  amountField
)

/** true only for real calendar days (rejects 2026-02-30, which Date would roll over to 2026-03-02) */
function isRealDate(day: string): boolean {
  const d = new Date(`${day}T12:00:00Z`)
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day
}

const dateField = z
  .string({ error: 'Payment date is required' })
  .min(1, 'Payment date is required')
  .refine((v) => /^\d{4}-\d{2}-\d{2}/.test(v) && isRealDate(v.slice(0, 10)), 'Enter a valid date')
  .refine((v) => v.slice(0, 10) >= '2000-01-01', 'Payment date cannot be before 2000')
  .refine((v) => v.slice(0, 10) <= ymd(new Date(Date.now() + 24 * 60 * 60 * 1000)), 'Payment date cannot be in the future')

const referenceField = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .max(60, 'Reference must be 60 characters or less')
    .regex(REFERENCE_RE, 'Reference can only contain letters, numbers, spaces and . _ # / -')
    .optional()
)
const paymentNotesField = z.preprocess(emptyToUndefined, z.string().trim().max(500, 'Notes must be 500 characters or less').optional())

/* ───────────── schemas ───────────── */

export const createPartnerSchema = z.object({
  name: nameField,
  phone: phoneField,
  email: emailField,
  address: addressField,
  notes: partnerNotesField,
})

export const updatePartnerSchema = createPartnerSchema.partial().extend({
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
})

export const createPartnerPaymentSchema = z.object({
  amount: amountFromInput,
  paymentDate: dateField,
  method: z.enum(PARTNER_PAYMENT_METHODS, { error: 'Choose a payment method' }).default('CASH'),
  reference: referenceField,
  notes: paymentNotesField,
})

// no defaults on update: a PATCH that omits `method` must leave it unchanged
export const updatePartnerPaymentSchema = createPartnerPaymentSchema
  .extend({ method: z.enum(PARTNER_PAYMENT_METHODS, { error: 'Choose a payment method' }) })
  .partial()

/** Reads a JSON body; returns null when it is missing or malformed so routes can answer 400 instead of 500. */
export async function readJson(request: Request): Promise<unknown | null> {
  if (!(request.headers.get('content-type') || '').toLowerCase().includes('application/json')) return null
  try {
    return await request.json()
  } catch {
    return null
  }
}

export type PartnerFormInput = z.input<typeof createPartnerSchema> & { status?: 'ACTIVE' | 'INACTIVE' }
export type PartnerPaymentFormInput = z.input<typeof createPartnerPaymentSchema>

/* ───────────── helpers ───────────── */

/** "YYYY-MM-DD" -> noon UTC, so the calendar day never shifts with the viewer's timezone. */
export function parsePaymentDate(value: string): Date {
  const day = value.slice(0, 10)
  return new Date(`${day}T12:00:00.000Z`)
}

export function isTooFarInFuture(date: Date): boolean {
  return date.getTime() > Date.now() + 36 * 60 * 60 * 1000
}

export const round2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100

export function zodMessage(error: z.ZodError): string {
  return error.issues.map((i) => i.message).join('; ')
}

/** { field: first message } so a form can show each error under its own field. */
export function zodFieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {}
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? '')
    if (key && !out[key]) out[key] = issue.message
  }
  return out
}
