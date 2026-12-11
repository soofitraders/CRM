'use client'

import { useEffect, useState } from 'react'
import type { ILedgerEntry } from '@/types/ledger'
import { fmtAED, fmtDate } from '../formatters'

/** Entries typed in through "Manual Entry" (the only ones that can be voided) */
const MANUAL_MODELS = ['ManualExpense', 'ManualIncome']

export default function LedgerEntryDetail({
  entry,
  onClose,
  canAdmin = false,
  onChanged,
}: {
  entry: ILedgerEntry
  onClose: () => void
  /** Super Admin / Admin: may mark entries reconciled and void manual entries */
  canAdmin?: boolean
  /** Called after the entry was changed, so the list and the totals reload */
  onChanged?: () => void
}) {
  const [voiding, setVoiding] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isManual = MANUAL_MODELS.includes(String(entry.referenceModel))

  const send = async (body: Record<string, unknown>) => {
    setBusy(true)
    setError('')
    try {
      const res = await fetch(`/api/ledger/${entry._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error((data as { error?: string }).error || 'Could not save the change')
      onChanged?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the change')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])

  const isCredit = entry.direction === 'CREDIT'
  const rows: [string, string][] = [
    ['Date', fmtDate(entry.date)],
    ['Entry Type', String(entry.entryType ?? '—').replace(/_/g, ' ')],
    ['Direction', isCredit ? '↑ Credit — Cash In' : '↓ Debit — Cash Out'],
    ['Amount', fmtAED(entry.amount)],
    ['Running Balance', fmtAED(entry.runningBalance ?? 0)],
    ['Description', entry.description || '—'],
    ['Category', entry.category || '—'],
    ['Account', entry.accountLabel || 'Cash'],
    ['Reference', entry.referenceModel || '—'],
    ['Reconciled', entry.isReconciled ? '✓ Yes' : '✗ No'],
    ['Note', entry.note || '—'],
  ]

  return (
    <div
      className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
        <div className={`p-5 flex items-start justify-between ${isCredit ? 'bg-emerald-600' : 'bg-red-600'}`}>
          <div>
            <p className="text-white/70 text-sm">{isCredit ? '↑ Cash In' : '↓ Cash Out'}</p>
            <p className="text-white font-bold text-2xl mt-0.5">{fmtAED(entry.amount)}</p>
            <p className="text-white/70 text-xs mt-1">{fmtDate(entry.date)}</p>
          </div>
          <button type="button" onClick={onClose} className="text-white/70 hover:text-white text-3xl leading-none mt-1">
            ×
          </button>
        </div>
        <div className="p-5 space-y-0 divide-y divide-gray-100">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between py-2.5 gap-4">
              <span className="text-xs font-semibold text-gray-400 uppercase tracking-wide shrink-0">{label}</span>
              <span className="text-sm text-gray-700 text-right max-w-[58%] break-words">{value}</span>
            </div>
          ))}
        </div>
        {canAdmin && (
          <div className="px-5 pb-3 space-y-2">
            {error && <p className="text-sm text-red-600">{error}</p>}
            {!voiding ? (
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void send({ action: 'reconcile', isReconciled: !entry.isReconciled })}
                  className="flex-1 py-2 border border-gray-300 rounded-xl text-sm font-medium hover:bg-gray-50 disabled:opacity-50"
                >
                  {entry.isReconciled ? 'Mark as not reconciled' : '✓ Mark as reconciled'}
                </button>
                {isManual && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setVoiding(true)}
                    className="flex-1 py-2 border border-red-300 text-red-700 rounded-xl text-sm font-medium hover:bg-red-50 disabled:opacity-50"
                  >
                    Void entry
                  </button>
                )}
              </div>
            ) : (
              <div className="border border-red-200 bg-red-50 rounded-xl p-3 space-y-2">
                <p className="text-xs text-red-700 font-semibold">
                  Void this entry? It is removed from the totals and the balance (it stays on record
                  {entry.referenceModel === 'ManualExpense' ? ', and its Expense is cancelled too' : ''}). This cannot be undone.
                </p>
                <input
                  type="text"
                  autoFocus
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Reason (required, e.g. entered by mistake)"
                  aria-label="Reason for voiding"
                  className="w-full border border-red-200 rounded-lg px-3 py-2 text-sm bg-white focus:ring-2 focus:ring-red-400"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setVoiding(false)
                      setReason('')
                      setError('')
                    }}
                    className="flex-1 py-2 border border-gray-300 bg-white rounded-lg text-sm hover:bg-gray-50"
                  >
                    Keep entry
                  </button>
                  <button
                    type="button"
                    disabled={busy || reason.trim().length < 3}
                    onClick={() => void send({ action: 'void', voidReason: reason.trim() })}
                    className="flex-1 py-2 bg-red-600 text-white rounded-lg text-sm font-semibold hover:bg-red-700 disabled:opacity-50"
                  >
                    {busy ? 'Voiding...' : 'Yes, void it'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        <div className="px-5 pb-5">
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 bg-gray-100 hover:bg-gray-200 rounded-xl text-sm font-medium text-gray-700"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
