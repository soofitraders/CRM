'use client'

import { useState } from 'react'
import { format } from 'date-fns'
import { useForm, type Resolver } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { X } from 'lucide-react'
import { PARTNER_PAYMENT_METHODS, PARTNER_METHOD_LABEL, createPartnerPaymentSchema } from '@/lib/validation/partner'

export interface PartnerPaymentValue {
  _id: string
  amount: number
  paymentDate: string
  method: string
  reference?: string
  notes?: string
}

interface FormValues {
  amount: string
  paymentDate: string
  method: string
  reference: string
  notes: string
}

interface Props {
  partner: { _id: string; name: string }
  payment?: PartnerPaymentValue | null
  onClose: () => void
  onSaved: () => void
}

const inputCls = 'w-full px-3 py-2 bg-cardBg border rounded text-bodyText'
const border = (bad: boolean) => (bad ? 'border-danger focus:outline-none focus:ring-1 focus:ring-danger' : 'border-borderSoft')

export default function PartnerPaymentModal({ partner, payment, onClose, onSaved }: Props) {
  const editing = !!payment
  const [serverError, setServerError] = useState<string | null>(null)

  const {
    register,
    handleSubmit,
    getValues,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    // Same rules as the server (lib/validation/partner.ts)
    resolver: zodResolver(createPartnerPaymentSchema) as unknown as Resolver<FormValues>,
    defaultValues: {
      amount: payment ? String(payment.amount) : '',
      paymentDate: payment ? payment.paymentDate.slice(0, 10) : format(new Date(), 'yyyy-MM-dd'),
      method: payment?.method || 'CASH',
      reference: payment?.reference || '',
      notes: payment?.notes || '',
    },
  })
  const needsReference = ['BANK_TRANSFER', 'CHEQUE'].includes(watch('method'))

  const onValid = async () => {
    setServerError(null)
    const form = getValues()
    try {
      const res = await fetch(
        editing ? `/api/partner-payments/${payment!._id}` : `/api/partners/${partner._id}/payments`,
        {
          method: editing ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: form.amount,
            paymentDate: form.paymentDate,
            method: form.method,
            reference: needsReference ? form.reference : '',
            notes: form.notes,
          }),
        }
      )
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const fields = (data.fieldErrors || {}) as Record<string, string>
        const known = Object.keys(fields).filter((k) => k in form)
        known.forEach((k) => setError(k as keyof FormValues, { message: fields[k] }))
        if (!known.length) setServerError(data.error || 'Failed to save payment')
        return
      }
      onSaved()
    } catch (err: any) {
      setServerError(err.message || 'Failed to save payment')
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <div className="bg-cardBg rounded-lg shadow-lg w-full max-w-2xl m-4 max-h-[90vh] overflow-y-auto">
        <div className="p-6 border-b border-borderSoft flex items-center justify-between">
          <div>
            <h2 className="text-xl font-semibold text-headingText">{editing ? 'Edit Payment' : 'Record Payment'}</h2>
            <p className="text-sm text-bodyText mt-1">{partner.name}</p>
          </div>
          <button onClick={onClose} className="text-bodyText hover:text-headingText" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form onSubmit={handleSubmit(onValid)} noValidate className="p-6 space-y-4">
          {serverError && <div className="p-3 rounded bg-danger/10 text-danger text-sm">{serverError}</div>}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-bodyText mb-1">Amount (AED) *</label>
              <input
                {...register('amount')}
                type="number"
                step="0.01"
                inputMode="decimal"
                placeholder="0.00"
                aria-invalid={!!errors.amount}
                className={`${inputCls} ${border(!!errors.amount)}`}
              />
              {errors.amount && <p className="text-danger text-xs mt-1">{errors.amount.message}</p>}
            </div>
            <div>
              <label className="block text-sm font-medium text-bodyText mb-1">Payment Date *</label>
              <input
                {...register('paymentDate')}
                type="date"
                max={format(new Date(), 'yyyy-MM-dd')}
                aria-invalid={!!errors.paymentDate}
                className={`${inputCls} ${border(!!errors.paymentDate)}`}
              />
              {errors.paymentDate && <p className="text-danger text-xs mt-1">{errors.paymentDate.message}</p>}
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-bodyText mb-1">Payment Method *</label>
            <select {...register('method')} className={`${inputCls} ${border(!!errors.method)}`}>
              {PARTNER_PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {PARTNER_METHOD_LABEL[m]}
                </option>
              ))}
            </select>
            {errors.method && <p className="text-danger text-xs mt-1">{errors.method.message}</p>}
          </div>

          {needsReference && (
            <div>
              <label className="block text-sm font-medium text-bodyText mb-1">
                {watch('method') === 'CHEQUE' ? 'Cheque Number' : 'Transfer Reference'} (optional)
              </label>
              <input
                {...register('reference')}
                maxLength={60}
                aria-invalid={!!errors.reference}
                className={`${inputCls} ${border(!!errors.reference)}`}
              />
              {errors.reference && <p className="text-danger text-xs mt-1">{errors.reference.message}</p>}
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-bodyText mb-1">Notes (optional)</label>
            <textarea
              {...register('notes')}
              rows={2}
              maxLength={500}
              aria-invalid={!!errors.notes}
              className={`${inputCls} ${border(!!errors.notes)}`}
            />
            {errors.notes && <p className="text-danger text-xs mt-1">{errors.notes.message}</p>}
          </div>

          <div className="flex justify-end gap-2 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-cardBg border border-borderSoft rounded text-bodyText hover:bg-sidebarMuted/10"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-4 py-2 bg-sidebarActiveBg text-white rounded hover:opacity-90 disabled:opacity-50"
            >
              {isSubmitting ? 'Saving…' : editing ? 'Save Changes' : 'Record Payment'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
