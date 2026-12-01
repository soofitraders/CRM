'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { format } from 'date-fns'
import { ArrowLeft, Plus, Edit, Trash2, Wallet, Receipt } from 'lucide-react'
import SectionCard from '@/components/ui/SectionCard'
import PageHeader from '@/components/ui/PageHeader'
import StatCard from '@/components/ui/StatCard'
import Table, { TableRow, TableCell } from '@/components/ui/Table'
import StatusChip from '@/components/ui/StatusChip'
import UrlExportMenu from '@/components/export/UrlExportMenu'
import PartnerFormModal from '@/components/partners/PartnerFormModal'
import PartnerPaymentModal, { PartnerPaymentValue } from '@/components/partners/PartnerPaymentModal'
import PartnerPagination, { PaginationInfo } from '@/components/partners/PartnerPagination'
import { PARTNER_PAYMENT_METHODS, PARTNER_METHOD_LABEL } from '@/lib/validation/partner'

interface Payment extends PartnerPaymentValue {
  createdBy?: { name: string }
}

const money = (n: number) =>
  `AED ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-borderSoft bg-cardBg p-4">
      <p className="text-xs text-sidebarMuted">{label}</p>
      <p className="text-lg font-bold mt-1 break-words text-headingText">{value}</p>
    </div>
  )
}

export default function PartnerHistoryPage() {
  const { id } = useParams<{ id: string }>()
  const { data: session } = useSession()
  const role = (session?.user as any)?.role as string | undefined
  const canEditPayments = role === 'SUPER_ADMIN' || role === 'ADMIN'

  const [partner, setPartner] = useState<any>(null)
  const [payments, setPayments] = useState<Payment[]>([])
  const [totalPaid, setTotalPaid] = useState(0)
  const [byMethod, setByMethod] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [method, setMethod] = useState('')
  const [pagination, setPagination] = useState<PaginationInfo>({ page: 1, limit: 10, total: 0, pages: 0 })

  const [showPayment, setShowPayment] = useState(false)
  const [editPayment, setEditPayment] = useState<Payment | null>(null)
  const [showEditPartner, setShowEditPartner] = useState(false)

  // only the newest request may update the screen (older, slower responses are ignored)
  const requestSeq = useRef(0)

  const load = useCallback(async () => {
    const seq = ++requestSeq.current
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams()
      if (dateFrom) qs.set('dateFrom', dateFrom)
      if (dateTo) qs.set('dateTo', dateTo)
      if (method) qs.set('method', method)
      qs.set('page', String(pagination.page))
      qs.set('limit', String(pagination.limit))
      const res = await fetch(`/api/partners/${id}/payments?${qs.toString()}`)
      const data = await res.json().catch(() => ({}))
      if (seq !== requestSeq.current) return
      if (!res.ok) throw new Error(data.error || 'Failed to load payment history')
      setPartner(data.partner)
      setPayments(data.payments || [])
      setTotalPaid(data.totalPaid || 0)
      setByMethod(data.byMethod || {})
      if (data.pagination) {
        // e.g. the last payment on the last page was deleted: step back one page
        if (data.pagination.pages > 0 && data.pagination.page > data.pagination.pages) {
          setPagination((prev) => ({ ...prev, page: data.pagination.pages }))
        } else {
          // keep the page the user chose; only refresh total / pages / limit
          setPagination((prev) => ({ ...data.pagination, page: prev.page }))
        }
      }
    } catch (err: any) {
      if (seq !== requestSeq.current) return
      setError(err.message || 'Failed to load payment history')
    } finally {
      if (seq === requestSeq.current) setLoading(false)
    }
  }, [id, dateFrom, dateTo, method, pagination.page, pagination.limit])

  // changing a filter starts again from page 1
  useEffect(() => {
    setPagination((prev) => (prev.page === 1 ? prev : { ...prev, page: 1 }))
  }, [dateFrom, dateTo, method])

  useEffect(() => {
    load()
  }, [load])

  const handleDelete = async (p: Payment) => {
    if (!confirm(`Delete this payment of ${money(p.amount)}? It will no longer count toward the total.`)) return
    try {
      const res = await fetch(`/api/partner-payments/${p._id}`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to delete payment')
      load()
    } catch (err: any) {
      alert(err.message || 'Failed to delete payment')
    }
  }

  const filtered = !!(dateFrom || dateTo || method)
  const exportUrl = (fmt: string) => {
    const p = new URLSearchParams({ format: fmt, partnerId: id })
    if (dateFrom) p.set('dateFrom', dateFrom)
    if (dateTo) p.set('dateTo', dateTo)
    if (method) p.set('method', method)
    return `/api/export/partners?${p.toString()}`
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={partner?.name || 'Partner'}
        subtitle={[partner?.phone, partner?.email, partner?.address].filter(Boolean).join(' · ') || 'Payment history'}
        actions={
          <>
            {partner && (
              <button
                onClick={() => setShowEditPartner(true)}
                className="flex items-center justify-center gap-2 px-4 py-2 bg-cardBg border border-borderSoft rounded-lg text-bodyText hover:bg-sidebarMuted/10"
              >
                <Edit className="w-4 h-4" />
                Edit
              </button>
            )}
            <button
              onClick={() => setShowPayment(true)}
              disabled={!partner || partner.status !== 'ACTIVE'}
              title={partner && partner.status !== 'ACTIVE' ? 'Partner is inactive' : undefined}
              className="flex items-center justify-center gap-2 px-4 py-2 bg-sidebarActiveBg text-white rounded-lg hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Plus className="w-4 h-4" />
              Record Payment
            </button>
          </>
        }
      />
      <div className="flex items-center gap-3">
        <Link href="/financials/management/partners" className="inline-flex items-center gap-1 text-sm text-bodyText underline">
          <ArrowLeft className="w-4 h-4" /> Back to Partners
        </Link>
        {partner && <StatusChip status={partner.status} variant={partner.status === 'ACTIVE' ? 'green' : 'default'} />}
      </div>

      {/* Filters */}
      <SectionCard>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <div>
            <label className="block text-sm font-medium text-bodyText mb-1">Date From</label>
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-full px-3 py-2 bg-cardBg border border-borderSoft rounded text-bodyText" />
          </div>
          <div>
            <label className="block text-sm font-medium text-bodyText mb-1">Date To</label>
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-full px-3 py-2 bg-cardBg border border-borderSoft rounded text-bodyText" />
          </div>
          <div>
            <label className="block text-sm font-medium text-bodyText mb-1">Payment Method</label>
            <select value={method} onChange={(e) => setMethod(e.target.value)} className="w-full px-3 py-2 bg-cardBg border border-borderSoft rounded text-bodyText">
              <option value="">All Methods</option>
              {PARTNER_PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {PARTNER_METHOD_LABEL[m]}
                </option>
              ))}
            </select>
          </div>
          <div className="flex gap-2 items-center justify-end">
            {filtered && (
              <button
                onClick={() => {
                  setDateFrom('')
                  setDateTo('')
                  setMethod('')
                }}
                className="px-3 py-2 border border-red-300 rounded-lg text-sm text-red-600 hover:bg-red-50"
              >
                Reset filters
              </button>
            )}
            <UrlExportMenu urlFor={exportUrl} />
          </div>
        </div>
      </SectionCard>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <StatCard
          icon={Wallet}
          value={money(totalPaid)}
          label={filtered ? 'Total Paid (filtered)' : 'Total Paid'}
        />
        <StatCard icon={Receipt} value={pagination.total} label="Payments" />
      </div>

      <SectionCard>
        <h3 className="text-sm font-semibold text-headingText mb-3">By payment method</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {PARTNER_PAYMENT_METHODS.map((m) => (
            <Kpi key={m} label={PARTNER_METHOD_LABEL[m]} value={money(byMethod[m] || 0)} />
          ))}
        </div>
      </SectionCard>

      {/* Payment History */}
      <SectionCard title="Payment History">
        {loading ? (
          <div className="py-12 text-center text-bodyText">Loading...</div>
        ) : error ? (
          <div className="py-12 text-center text-red-600">{error}</div>
        ) : payments.length === 0 ? (
          <div className="py-12 text-center text-sidebarMuted">
            {filtered ? 'No payments match these filters.' : 'No payments recorded yet.'}
          </div>
        ) : (
          <Table headers={['Date', 'Amount', 'Method', 'Reference', 'Notes', 'Recorded By', ...(canEditPayments ? ['Actions'] : [])]}>
            {payments.map((p) => (
              <TableRow key={p._id}>
                <TableCell>{format(new Date(p.paymentDate), 'MMM dd, yyyy')}</TableCell>
                <TableCell>
                  <span className="font-semibold">{money(p.amount)}</span>
                </TableCell>
                <TableCell>{PARTNER_METHOD_LABEL[p.method] || p.method}</TableCell>
                <TableCell>{p.reference || '—'}</TableCell>
                <TableCell>{p.notes || '—'}</TableCell>
                <TableCell>{p.createdBy?.name || '—'}</TableCell>
                {canEditPayments && (
                  <TableCell>
                    <div className="flex gap-2">
                      <button onClick={() => setEditPayment(p)} className="p-1 text-sidebarActiveBg hover:bg-sidebarMuted/10 rounded" title="Edit">
                        <Edit className="w-4 h-4" />
                      </button>
                      <button onClick={() => handleDelete(p)} className="p-1 text-red-600 hover:bg-red-50 rounded" title="Delete">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </Table>
        )}
        {!loading && !error && (
          <PartnerPagination pagination={pagination} noun="payments" onPage={(page) => setPagination((prev) => ({ ...prev, page }))} />
        )}
      </SectionCard>

      {(showPayment || editPayment) && partner && (
        <PartnerPaymentModal
          partner={partner}
          payment={editPayment}
          onClose={() => {
            setShowPayment(false)
            setEditPayment(null)
          }}
          onSaved={() => {
            setShowPayment(false)
            setEditPayment(null)
            load()
          }}
        />
      )}
      {showEditPartner && partner && (
        <PartnerFormModal
          partner={partner}
          onClose={() => setShowEditPartner(false)}
          onSaved={() => {
            setShowEditPartner(false)
            load()
          }}
        />
      )}
    </div>
  )
}
