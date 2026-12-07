'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { format } from 'date-fns'
import { Plus, Edit, Wallet, History, Users } from 'lucide-react'
import SectionCard from '@/components/ui/SectionCard'
import PageHeader from '@/components/ui/PageHeader'
import StatCard from '@/components/ui/StatCard'
import Table, { TableRow, TableCell } from '@/components/ui/Table'
import StatusChip from '@/components/ui/StatusChip'
import UrlExportMenu from '@/components/export/UrlExportMenu'
import PartnerFormModal, { PartnerFormValue } from '@/components/partners/PartnerFormModal'
import PartnerPaymentModal from '@/components/partners/PartnerPaymentModal'
import PartnerPagination, { PaginationInfo } from '@/components/partners/PartnerPagination'

interface PartnerRow extends PartnerFormValue {
  _id: string
  status: 'ACTIVE' | 'INACTIVE'
  totalPaid: number
  paymentCount: number
  lastPaymentDate: string | null
}

const money = (n: number) =>
  `AED ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export default function PartnersPage() {
  const [partners, setPartners] = useState<PartnerRow[]>([])
  const [summary, setSummary] = useState({ totalPartners: 0, totalPaid: 0 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [pagination, setPagination] = useState<PaginationInfo>({ page: 1, limit: 10, total: 0, pages: 0 })

  const [formPartner, setFormPartner] = useState<PartnerFormValue | null | undefined>(undefined) // undefined = closed, null = new
  const [payPartner, setPayPartner] = useState<PartnerRow | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams()
      if (search.trim()) qs.set('search', search.trim())
      if (status) qs.set('status', status)
      qs.set('page', String(pagination.page))
      qs.set('limit', String(pagination.limit))
      const res = await fetch(`/api/partners?${qs.toString()}`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to load partners')
      setPartners(data.partners || [])
      setSummary(data.summary || { totalPartners: 0, totalPaid: 0 })
      if (data.pagination) {
        // a deleted/filtered-away last page: go back to the last page that still exists
        if (data.pagination.pages > 0 && data.pagination.page > data.pagination.pages) {
          setPagination((prev) => ({ ...prev, page: data.pagination.pages }))
        } else {
          setPagination(data.pagination)
        }
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load partners')
    } finally {
      setLoading(false)
    }
  }, [search, status, pagination.page, pagination.limit])

  // a new search or status filter starts again from page 1
  useEffect(() => {
    setPagination((prev) => (prev.page === 1 ? prev : { ...prev, page: 1 }))
  }, [search, status])

  useEffect(() => {
    const t = setTimeout(load, 250)
    return () => clearTimeout(t)
  }, [load])

  return (
    <div className="space-y-6">
      <PageHeader
        title="Partners"
        subtitle="Add partners and keep a record of the payments made to them"
        actions={
          <button
            onClick={() => setFormPartner(null)}
            className="flex items-center justify-center gap-2 px-4 py-2 bg-sidebarActiveBg text-white rounded-lg hover:opacity-90"
          >
            <Plus className="w-4 h-4" />
            Add Partner
          </button>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <StatCard icon={Users} value={summary.totalPartners} label="Partners" />
        <StatCard icon={Wallet} value={money(summary.totalPaid)} label="Total Paid to Partners" />
      </div>

      {/* Filters */}
      <SectionCard>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <div className="md:col-span-2">
            <label className="block text-sm font-medium text-bodyText mb-1">Search</label>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name, phone or email"
              className="w-full px-3 py-2 bg-cardBg border border-borderSoft rounded text-bodyText"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-bodyText mb-1">Status</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="w-full px-3 py-2 bg-cardBg border border-borderSoft rounded text-bodyText"
            >
              <option value="">All Statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </div>
          <div className="flex gap-2 items-center justify-end">
            {(search || status) && (
              <button
                onClick={() => {
                  setSearch('')
                  setStatus('')
                }}
                className="px-3 py-2 border border-red-300 rounded-lg text-sm text-red-600 hover:bg-red-50"
              >
                Reset filters
              </button>
            )}
            <UrlExportMenu urlFor={(f) => `/api/export/partners?format=${f}`} />
          </div>
        </div>
      </SectionCard>

      {/* Partners Table */}
      <SectionCard>
        {loading ? (
          <div className="py-12 text-center text-bodyText">Loading...</div>
        ) : error ? (
          <div className="py-12 text-center text-red-600">{error}</div>
        ) : partners.length === 0 ? (
          <div className="py-12 text-center text-sidebarMuted">
            No partners yet. Click <strong>Add Partner</strong> to create the first one.
          </div>
        ) : (
          <Table headers={['Name', 'Contact', 'Total Paid', 'Last Payment', 'Status', 'Actions']}>
            {partners.map((p) => (
              <TableRow key={p._id}>
                <TableCell className="whitespace-nowrap">
                  <Link href={`/financials/management/partners/${p._id}`} className="font-medium text-headingText hover:underline">
                    {p.name}
                  </Link>
                </TableCell>
                <TableCell>
                  <div>{p.phone || '—'}</div>
                  <div className="text-xs text-sidebarMuted">{p.email || '—'}</div>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <span className="font-semibold">{money(p.totalPaid)}</span>
                  <div className="text-xs text-sidebarMuted">{p.paymentCount} payment(s)</div>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {p.lastPaymentDate ? format(new Date(p.lastPaymentDate), 'MMM dd, yyyy') : 'N/A'}
                </TableCell>
                <TableCell>
                  <StatusChip status={p.status} variant={p.status === 'ACTIVE' ? 'green' : 'default'} />
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setPayPartner(p)}
                      disabled={p.status !== 'ACTIVE'}
                      className="flex items-center gap-1 px-2 py-1 text-sm text-sidebarActiveBg hover:bg-sidebarMuted/10 rounded disabled:opacity-40 disabled:cursor-not-allowed"
                      title={p.status === 'ACTIVE' ? 'Record Payment' : 'Partner is inactive'}
                    >
                      <Wallet className="w-4 h-4" /> Pay
                    </button>
                    <Link
                      href={`/financials/management/partners/${p._id}`}
                      className="flex items-center gap-1 px-2 py-1 text-sm text-sidebarActiveBg hover:bg-sidebarMuted/10 rounded"
                      title="View payment history"
                    >
                      <History className="w-4 h-4" /> History
                    </Link>
                    <button
                      onClick={() => setFormPartner(p)}
                      className="p-1 text-sidebarActiveBg hover:bg-sidebarMuted/10 rounded"
                      title="Edit partner"
                    >
                      <Edit className="w-4 h-4" />
                    </button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </Table>
        )}
        {!loading && !error && (
          <PartnerPagination pagination={pagination} noun="partners" onPage={(page) => setPagination((prev) => ({ ...prev, page }))} />
        )}
      </SectionCard>

      {formPartner !== undefined && (
        <PartnerFormModal
          partner={formPartner}
          onClose={() => setFormPartner(undefined)}
          onSaved={() => {
            setFormPartner(undefined)
            load()
          }}
        />
      )}
      {payPartner && (
        <PartnerPaymentModal
          partner={payPartner}
          onClose={() => setPayPartner(null)}
          onSaved={() => {
            setPayPartner(null)
            load()
          }}
        />
      )}
    </div>
  )
}
