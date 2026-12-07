'use client'

import { useState } from 'react'
import { useForm, type Resolver } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { X } from 'lucide-react'
import { createPartnerSchema } from '@/lib/validation/partner'

export interface PartnerFormValue {
  _id?: string
  name: string
  phone?: string
  email?: string
  address?: string
  notes?: string
  status?: 'ACTIVE' | 'INACTIVE'
}

interface FormValues {
  name: string
  phone: string
  email: string
  address: string
  notes: string
  status: 'ACTIVE' | 'INACTIVE'
}

interface Props {
  partner?: PartnerFormValue | null
  onClose: () => void
  onSaved: () => void
}

// Same rules as the server (lib/validation/partner.ts), so the form and the API always agree.
const formSchema = createPartnerSchema.extend({ status: z.enum(['ACTIVE', 'INACTIVE']) })

const inputCls = 'w-full px-3 py-2 bg-cardBg border rounded text-bodyText'
const border = (bad: boolean) => (bad ? 'border-danger focus:outline-none focus:ring-1 focus:ring-danger' : 'border-borderSoft')

export default function PartnerFormModal({ partner, onClose, onSaved }: Props) {
  const editing = !!partner?._id
  const [serverError, setServerError] = useState<string | null>(null)

  const {
    register,
    handleSubmit,
    getValues,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema) as unknown as Resolver<FormValues>,
    defaultValues: {
      name: partner?.name || '',
      phone: partner?.phone || '',
      email: partner?.email || '',
      address: partner?.address || '',
      notes: partner?.notes || '',
      status: partner?.status || 'ACTIVE',
    },
  })

  // handleSubmit only runs this when every field is valid
  const onValid = async () => {
    setServerError(null)
    const form = getValues()
    try {
      const res = await fetch(editing ? `/api/partners/${partner!._id}` : '/api/partners', {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editing ? form : { ...form, status: undefined }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        // the server found a problem the form could not (e.g. the name is already used): show it on that field
        const fields = (data.fieldErrors || {}) as Record<string, string>
        const known = Object.keys(fields).filter((k) => k in form)
        known.forEach((k) => setError(k as keyof FormValues, { message: fields[k] }))
        if (!known.length) setServerError(data.error || 'Failed to save partner')
        return
      }
      onSaved()
    } catch (err: any) {
      setServerError(err.message || 'Failed to save partner')
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <div className="bg-cardBg rounded-lg shadow-lg w-full max-w-2xl m-4 max-h-[90vh] overflow-y-auto">
        <div className="p-6 border-b border-borderSoft flex items-center justify-between">
          <h2 className="text-xl font-semibold text-headingText">{editing ? 'Edit Partner' : 'Add Partner'}</h2>
          <button onClick={onClose} className="text-bodyText hover:text-headingText" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form onSubmit={handleSubmit(onValid)} noValidate className="p-6 space-y-4">
          {serverError && <div className="p-3 rounded bg-danger/10 text-danger text-sm">{serverError}</div>}

          <div>
            <label className="block text-sm font-medium text-bodyText mb-1">Name *</label>
            <input
              {...register('name')}
              placeholder="Full name"
              maxLength={100}
              aria-invalid={!!errors.name}
              className={`${inputCls} ${border(!!errors.name)}`}
            />
            {errors.name && <p className="text-danger text-xs mt-1">{errors.name.message}</p>}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-bodyText mb-1">Phone</label>
              <input
                {...register('phone')}
                type="tel"
                inputMode="tel"
                placeholder="+971 50 123 4567"
                maxLength={25}
                aria-invalid={!!errors.phone}
                className={`${inputCls} ${border(!!errors.phone)}`}
              />
              {errors.phone && <p className="text-danger text-xs mt-1">{errors.phone.message}</p>}
            </div>
            <div>
              <label className="block text-sm font-medium text-bodyText mb-1">Email</label>
              <input
                {...register('email')}
                type="email"
                placeholder="name@example.com"
                maxLength={254}
                aria-invalid={!!errors.email}
                className={`${inputCls} ${border(!!errors.email)}`}
              />
              {errors.email && <p className="text-danger text-xs mt-1">{errors.email.message}</p>}
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-bodyText mb-1">Address</label>
            <input
              {...register('address')}
              maxLength={200}
              aria-invalid={!!errors.address}
              className={`${inputCls} ${border(!!errors.address)}`}
            />
            {errors.address && <p className="text-danger text-xs mt-1">{errors.address.message}</p>}
          </div>

          <div>
            <label className="block text-sm font-medium text-bodyText mb-1">Notes</label>
            <textarea
              {...register('notes')}
              rows={2}
              maxLength={500}
              aria-invalid={!!errors.notes}
              className={`${inputCls} ${border(!!errors.notes)}`}
            />
            {errors.notes && <p className="text-danger text-xs mt-1">{errors.notes.message}</p>}
          </div>

          {editing && (
            <div>
              <label className="block text-sm font-medium text-bodyText mb-1">Status</label>
              <select {...register('status')} className={`${inputCls} border-borderSoft`}>
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
              </select>
            </div>
          )}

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
              {isSubmitting ? 'Saving…' : editing ? 'Save Changes' : 'Add Partner'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
