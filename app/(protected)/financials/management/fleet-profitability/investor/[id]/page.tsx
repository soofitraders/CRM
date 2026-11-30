'use client'

import { Suspense, useEffect, useMemo, useState } from 'react'
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { format } from 'date-fns'
import { ArrowLeft } from 'lucide-react'
import SectionCard from '@/components/ui/SectionCard'
import PageHeader from '@/components/ui/PageHeader'
import Table, { TableRow, TableCell } from '@/components/ui/Table'
import UrlExportMenu from '@/components/export/UrlExportMenu'

const aed = (n: number | null | undefined) =>
  n == null ? 'not entered' : `AED ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const profitClass = (n: number) => (n < 0 ? 'text-red-600' : 'text-green-700')

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="rounded-lg border border-borderSoft bg-cardBg p-4">
      <p className="text-xs text-sidebarMuted">{label}</p>
      <p className={`text-lg font-bold mt-1 break-words ${tone || 'text-headingText'}`}>{value}</p>
      {hint && <p className="text-[11px] text-sidebarMuted mt-1">{hint}</p>}
    </div>
  )
}

function InvestorStatementInner() {
  const { id } = useParams() as { id: string }
  // Opens with the dates and "who pays" choice from the Fleet Profitability page (kept in the address)
  const router = useRouter()
  const pathname = usePathname()
  const sp = useSearchParams()
  const [dateFrom, setDateFrom] = useState(sp.get('dateFrom') || '')
  const [dateTo, setDateTo] = useState(sp.get('dateTo') || '')
  const [bearer, setBearer] = useState<'COMPANY' | 'INVESTOR'>(sp.get('investorBearsExpenses') === 'true' ? 'INVESTOR' : 'COMPANY')
  const [data, setData] = useState<any>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const query = useMemo(() => {
    const p = new URLSearchParams({ investorId: id })
    if (dateFrom) p.set('dateFrom', dateFrom)
    if (dateTo) p.set('dateTo', dateTo)
    if (bearer === 'INVESTOR') p.set('investorBearsExpenses', 'true')
    return p
  }, [id, dateFrom, dateTo, bearer])

  const filterQs = useMemo(() => {
    const p = new URLSearchParams()
    if (dateFrom) p.set('dateFrom', dateFrom)
    if (dateTo) p.set('dateTo', dateTo)
    if (bearer === 'INVESTOR') p.set('investorBearsExpenses', 'true')
    return p.toString()
  }, [dateFrom, dateTo, bearer])

  useEffect(() => {
    router.replace(filterQs ? `${pathname}?${filterQs}` : pathname, { scroll: false })
  }, [filterQs])  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    (async () => {
      setLoading(true)
      try {
        const res = await fetch(`/api/reports/investor-statement?${query.toString()}`)
        if (res.status === 403) throw new Error('You do not have access to this statement. It is for Super Admin, Admin and Finance.')
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Failed to load the statement')
        setData(await res.json())
        setError(null)
      } catch (e: any) {
        setError(e.message || 'Failed to load the statement')
      } finally {
        setLoading(false)
      }
    })()
  }, [query.toString()])  // eslint-disable-line react-hooks/exhaustive-deps

  const exportUrl = (fmt: string) => {
    const p = new URLSearchParams(query.toString()); p.set('view', 'statement'); p.set('format', fmt)
    return `/api/export/reports/fleet-profitability?${p.toString()}`
  }
  const inv = data?.investor
  const t = data?.totals

  return (
    <div className="space-y-6">
      <PageHeader title={inv ? `Investor statement - ${inv.name}` : 'Investor statement'} subtitle="Revenue, expenses, commission and what the investor has earned, car by car" />
      <Link href={`/financials/management/fleet-profitability${filterQs ? `?${filterQs}` : ''}`} className="inline-flex items-center gap-1 text-sm text-bodyText underline"><ArrowLeft className="w-4 h-4" /> Back to Fleet Profitability</Link>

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
            <label className="block text-sm font-medium text-bodyText mb-1">Who pays garage &amp; fees?</label>
            <select value={bearer} onChange={(e) => setBearer(e.target.value as 'COMPANY' | 'INVESTOR')} className="w-full px-3 py-2 bg-cardBg border border-borderSoft rounded text-bodyText">
              <option value="COMPANY">The company (default)</option>
              <option value="INVESTOR">The investor</option>
            </select>
            <p className="text-[11px] text-sidebarMuted mt-1">{bearer === 'COMPANY' ? 'The investor share is not reduced.' : 'Costs are taken off the investor share.'}</p>
          </div>
          <div className="flex gap-2 items-center justify-end pb-2">
            {(dateFrom || dateTo || bearer !== 'COMPANY') && (
              <button onClick={() => { setDateFrom(''); setDateTo(''); setBearer('COMPANY') }} className="px-3 py-2 border border-red-300 rounded-lg text-sm text-red-600 hover:bg-red-50">Reset filters</button>
            )}
            <UrlExportMenu urlFor={(f) => exportUrl(f) as string} />
          </div>
        </div>
      </SectionCard>

      {loading && !data ? (
        <SectionCard><div className="py-12 text-center text-bodyText">Loading...</div></SectionCard>
      ) : error ? (
        <SectionCard><div className="py-12 text-center text-red-600">{error}</div></SectionCard>
      ) : !inv ? (
        <SectionCard><div className="py-12 text-center text-sidebarMuted">This investor has no vehicles.</div></SectionCard>
      ) : (
        <>
          <SectionCard>
            <h3 className="text-sm font-semibold text-headingText mb-3">{inv.name} - {inv.vehicles} vehicle{inv.vehicles === 1 ? '' : 's'} - company commission {inv.commissionPercent}%</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Kpi label="Investment" value={inv.investmentMissing >= inv.vehicles ? 'not entered' : aed(inv.investment)} hint={inv.investmentMissing ? `${inv.investmentMissing} car(s) not entered` : 'Shown separately, not in profit'} />
              <Kpi label="Revenue (ex VAT)" value={aed(inv.revenue)} hint={`VAT collected ${aed(inv.vatCollected)} (not income)`} />
              <Kpi label="Company commission" value={aed(inv.commission)} hint={`${inv.commissionPercent}% of revenue`} />
              <Kpi label="Investor share" value={aed(inv.investorShare)} hint="Revenue minus commission" />
              <Kpi label="Expenses" value={aed(inv.totalExpenses)} hint={`Garage ${aed(inv.maintenance)} - Fees ${aed(inv.taxesFees)} - Other ${aed(inv.otherExpenses)}`} />
              <Kpi label="Charged to investor" value={aed(inv.expensesChargedToInvestor)} hint={bearer === 'COMPANY' ? 'Company pays the expenses' : 'Deducted from the share'} />
              <Kpi label="Investor net profit" value={aed(inv.investorNetProfit)} tone={profitClass(inv.investorNetProfit)} />
              <Kpi label="Payouts paid / balance" value={`${aed(inv.payoutsPaid)}`} hint={`Balance ${aed(inv.balance)}${inv.payoutsPending ? ` - ${aed(inv.payoutsPending)} pending` : ''}`} />
            </div>
          </SectionCard>

          <SectionCard>
            <h3 className="text-sm font-semibold text-headingText mb-3">Vehicles</h3>
            <div className="text-sm [&_td]:px-3 [&_td]:py-3 [&_th]:px-3 [&_th]:py-3 [&_td]:whitespace-nowrap"><Table stickyFirstColumn headers={['Vehicle', 'Investment', 'Revenue', 'Expenses', 'Commission', 'Investor share', 'Charged to investor', 'Investor net', 'Recovered']}>
              {data.vehicles.map((r: any) => (
                <TableRow key={r.vehicleId}>
                  <TableCell>{r.plateNumber} - {r.brand} {r.model}</TableCell>
                  <TableCell><span className={r.purchaseCost == null ? 'text-sidebarMuted' : ''}>{aed(r.purchaseCost)}</span></TableCell>
                  <TableCell>{aed(r.revenue)}</TableCell>
                  <TableCell>{aed(r.totalExpenses)}</TableCell>
                  <TableCell>{aed(r.commission)}</TableCell>
                  <TableCell>{aed(r.investorShare)}</TableCell>
                  <TableCell>{aed(r.expensesChargedToInvestor)}</TableCell>
                  <TableCell><span className={`font-semibold ${profitClass(r.investorNetProfit)}`}>{aed(r.investorNetProfit)}</span></TableCell>
                  <TableCell>{r.recoveredPercent == null ? '—' : `${r.recoveredPercent}%`}</TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell><b>TOTAL</b></TableCell>
                <TableCell><b>{t.purchaseMissing >= t.vehicles ? 'not entered' : aed(t.purchaseCost)}</b></TableCell>
                <TableCell><b>{aed(t.revenue)}</b></TableCell>
                <TableCell><b>{aed(t.totalExpenses)}</b></TableCell>
                <TableCell><b>{aed(t.commission)}</b></TableCell>
                <TableCell><b>{aed(t.investorShare)}</b></TableCell>
                <TableCell><b>{aed(t.expensesChargedToInvestor)}</b></TableCell>
                <TableCell><b className={profitClass(t.investorNetProfit)}>{aed(t.investorNetProfit)}</b></TableCell>
                <TableCell>{''}</TableCell>
              </TableRow>
            </Table></div>
          </SectionCard>

          <SectionCard>
            <h3 className="text-sm font-semibold text-headingText mb-3">Payouts</h3>
            {data.payouts.length === 0 ? (
              <p className="text-sm text-sidebarMuted">No payouts have been created for this investor yet.</p>
            ) : (
              <div className="text-sm [&_td]:px-3 [&_td]:py-3 [&_th]:px-3 [&_th]:py-3 [&_td]:whitespace-nowrap"><Table stickyFirstColumn headers={['Period', 'Status', 'Revenue', 'Commission', 'Net payout', '']}>
                {data.payouts.map((p: any) => (
                  <TableRow key={p.id}>
                    <TableCell>{format(new Date(String(p.periodFrom).slice(0, 10) + 'T12:00:00'), 'MMM dd, yyyy')} - {format(new Date(String(p.periodTo).slice(0, 10) + 'T12:00:00'), 'MMM dd, yyyy')}</TableCell>
                    <TableCell>{p.status}</TableCell>
                    <TableCell>{aed(p.revenue)}</TableCell>
                    <TableCell>{aed(p.commission)}</TableCell>
                    <TableCell>{aed(p.netPayout)}</TableCell>
                    <TableCell><Link className="text-xs underline text-bodyText" href={`/financials/management/investor-payouts/${p.id}`}>Open</Link></TableCell>
                  </TableRow>
                ))}
              </Table></div>
            )}
          </SectionCard>
        </>
      )}
    </div>
  )
}

export default function InvestorStatementPage() {
  return (
    <Suspense fallback={<div className="py-12 text-center text-bodyText">Loading...</div>}>
      <InvestorStatementInner />
    </Suspense>
  )
}
