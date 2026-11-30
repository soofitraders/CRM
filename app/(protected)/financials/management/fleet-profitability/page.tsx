'use client'

import { Suspense, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { format, subDays, startOfYear } from 'date-fns'
import SectionCard from '@/components/ui/SectionCard'
import PageHeader from '@/components/ui/PageHeader'
import Table, { TableRow, TableCell } from '@/components/ui/Table'
import UrlExportMenu from '@/components/export/UrlExportMenu'

interface Row {
  vehicleId: string; plateNumber: string; brand: string; model: string; year: number
  ownershipType: 'COMPANY' | 'INVESTOR'; investorId: string | null; investorName: string | null; commissionPercent: number | null
  purchaseCost: number | null; purchaseDate: string | null; purchaseSource: 'VEHICLE' | 'EXPENSE' | 'NONE'
  revenue: number; vatCollected: number; revenueSource: 'INVOICES' | 'BOOKINGS' | 'NONE'
  maintenance: number; taxesFees: number; otherExpenses: number; totalExpenses: number; operatingProfit: number
  commission: number; investorShare: number; expensesChargedToInvestor: number; investorNetProfit: number; companyProfit: number
  recoveredPercent: number | null
}
interface Totals {
  vehicles: number; purchaseCost: number; purchaseMissing: number; revenue: number; vatCollected: number
  maintenance: number; taxesFees: number; otherExpenses: number; totalExpenses: number; operatingProfit: number
  commission: number; investorShare: number; expensesChargedToInvestor: number; investorNetProfit: number; companyProfit: number
}
interface InvestorRow {
  investorId: string; name: string; commissionPercent: number; vehicles: number; investment: number; investmentMissing: number
  revenue: number; totalExpenses: number; commission: number; investorShare: number; expensesChargedToInvestor: number
  investorNetProfit: number; companyProfit: number; payoutsPaid: number; payoutsPending: number; balance: number
}
interface Report { rows: Row[]; company: Totals; investor: Totals; fleet: Totals; investors: InvestorRow[] }

const aed = (n: number | null | undefined) =>
  n == null ? 'not entered' : `AED ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
/** purchase total: 'not entered' when none of the cars has a price yet (never a misleading 0) */
const invested = (t: { purchaseCost: number; purchaseMissing: number; vehicles: number }) =>
  t.vehicles > 0 && t.purchaseMissing >= t.vehicles ? 'not entered' : aed(t.purchaseCost)
const car = (r: { plateNumber: string; brand: string; model: string }) => `${r.plateNumber} - ${r.brand} ${r.model}`
const profitClass = (n: number) => (n < 0 ? 'text-red-600' : 'text-green-700')

type Tab = 'overview' | 'company' | 'investor' | 'investors' | 'prices'
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'company', label: 'Company vehicles' },
  { id: 'investor', label: 'Investor vehicles' },
  { id: 'investors', label: 'Investors' },
  { id: 'prices', label: 'Purchase prices' },
]

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="rounded-lg border border-borderSoft bg-cardBg p-4">
      <p className="text-xs text-sidebarMuted">{label}</p>
      <p className={`text-xl font-bold mt-1 break-words ${tone || 'text-headingText'}`}>{value}</p>
      {hint && <p className="text-[11px] text-sidebarMuted mt-1">{hint}</p>}
    </div>
  )
}

function FleetProfitabilityInner() {
  // The filters live in the web address, so a refresh, the back button, a shared link and the
  // Statement page all keep what was chosen.
  const router = useRouter()
  const pathname = usePathname()
  const sp = useSearchParams()
  const tabFromUrl = sp.get('tab') as Tab | null
  const [tab, setTab] = useState<Tab>(tabFromUrl && TABS.some((t) => t.id === tabFromUrl) ? tabFromUrl : 'overview')
  const [dateFrom, setDateFrom] = useState(sp.get('dateFrom') || '')
  const [dateTo, setDateTo] = useState(sp.get('dateTo') || '')
  const [vehicleId, setVehicleId] = useState(sp.get('vehicleId') || '')
  const [investorId, setInvestorId] = useState(sp.get('investorId') || '')
  const [bearer, setBearer] = useState<'COMPANY' | 'INVESTOR'>(sp.get('investorBearsExpenses') === 'true' ? 'INVESTOR' : 'COMPANY')
  const [data, setData] = useState<Report | null>(null)
  const [options, setOptions] = useState<{ vehicles: Row[]; investors: InvestorRow[] }>({ vehicles: [], investors: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [edits, setEdits] = useState<Record<string, { price: string; date: string }>>({})
  const [savingId, setSavingId] = useState<string | null>(null)

  const query = useMemo(() => {
    const p = new URLSearchParams()
    if (dateFrom) p.set('dateFrom', dateFrom)
    if (dateTo) p.set('dateTo', dateTo)
    if (vehicleId) p.set('vehicleId', vehicleId)
    if (investorId) p.set('investorId', investorId)
    if (bearer === 'INVESTOR') p.set('investorBearsExpenses', 'true')
    return p
  }, [dateFrom, dateTo, vehicleId, investorId, bearer])

  const load = async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/reports/fleet-profitability?${query.toString()}`)
      if (res.status === 403) throw new Error('You do not have access to this report. It is for Super Admin, Admin and Finance.')
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Failed to load the report')
      const json: Report = await res.json()
      setData(json)
      setError(null)
      // filter dropdowns always list everything, not only what the filters left
      if (!vehicleId && !investorId) setOptions({ vehicles: json.rows, investors: json.investors })
    } catch (e: any) {
      setError(e.message || 'Failed to load the report')
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { load() }, [query.toString()])  // eslint-disable-line react-hooks/exhaustive-deps

  // keep the address in step with the filters and the tab
  useEffect(() => {
    const p = new URLSearchParams(query.toString())
    if (tab !== 'overview') p.set('tab', tab)
    const qs = p.toString()
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
  }, [query.toString(), tab])  // eslint-disable-line react-hooks/exhaustive-deps

  // what the Statement page needs to open with the same dates and "who pays" choice
  const statementHref = (investorIdValue: string) => {
    const p = new URLSearchParams()
    if (dateFrom) p.set('dateFrom', dateFrom)
    if (dateTo) p.set('dateTo', dateTo)
    if (bearer === 'INVESTOR') p.set('investorBearsExpenses', 'true')
    const qs = p.toString()
    return `/financials/management/fleet-profitability/investor/${investorIdValue}${qs ? `?${qs}` : ''}`
  }

  const filtersChanged = !!(dateFrom || dateTo || vehicleId || investorId || bearer !== 'COMPANY')
  const resetFilters = () => { setDateFrom(''); setDateTo(''); setVehicleId(''); setInvestorId(''); setBearer('COMPANY') }

  const preset = (days: number | 'year' | 'all') => {
    const today = new Date()
    if (days === 'all') { setDateFrom(''); setDateTo(''); return }
    setDateTo(format(today, 'yyyy-MM-dd'))
    setDateFrom(format(days === 'year' ? startOfYear(today) : subDays(today, days), 'yyyy-MM-dd'))
  }

  const exportUrl = (view: string, fmt: string) => {
    const p = new URLSearchParams(query.toString())
    p.set('view', view); p.set('format', fmt)
    return `/api/export/reports/fleet-profitability?${p.toString()}`
  }
  const ExportLinks = ({ view }: { view: string }) => <UrlExportMenu urlFor={(f) => exportUrl(view, f)} />

  const savePrice = async (r: Row) => {
    const e = edits[r.vehicleId]
    if (!e) return
    setSavingId(r.vehicleId)
    try {
      const body: any = {}
      if (e.price !== undefined) body.purchasePrice = e.price === '' ? null : Number(e.price)
      if (e.date !== undefined) body.purchaseDate = e.date === '' ? null : e.date
      const res = await fetch(`/api/vehicles/${r.vehicleId}/purchase`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Failed to save')
      setEdits((prev) => { const n = { ...prev }; delete n[r.vehicleId]; return n })
      await load()
    } catch (err: any) {
      alert(err.message || 'Failed to save')
    } finally {
      setSavingId(null)
    }
  }

  const companyRows = data?.rows.filter((r) => r.ownershipType === 'COMPANY') || []
  const investorRows = data?.rows.filter((r) => r.ownershipType === 'INVESTOR') || []
  const missing = data ? data.fleet.purchaseMissing : 0
  const th = 'text-right'

  return (
    <div className="space-y-6">
      <PageHeader title="Fleet Profitability" subtitle="What each vehicle cost, earned and left over - company-owned and investor-owned" />

      {/* Filters */}
      <SectionCard>
        <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
          <div>
            <label className="block text-sm font-medium text-bodyText mb-1">Date From</label>
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-full px-3 py-2 bg-cardBg border border-borderSoft rounded text-bodyText" />
          </div>
          <div>
            <label className="block text-sm font-medium text-bodyText mb-1">Date To</label>
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-full px-3 py-2 bg-cardBg border border-borderSoft rounded text-bodyText" />
          </div>
          <div>
            <label className="block text-sm font-medium text-bodyText mb-1">Vehicle</label>
            <select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} className="w-full px-3 py-2 bg-cardBg border border-borderSoft rounded text-bodyText">
              <option value="">All vehicles</option>
              {options.vehicles.map((v) => <option key={v.vehicleId} value={v.vehicleId}>{car(v)}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-bodyText mb-1">Investor</label>
            <select value={investorId} onChange={(e) => setInvestorId(e.target.value)} className="w-full px-3 py-2 bg-cardBg border border-borderSoft rounded text-bodyText">
              <option value="">All investors</option>
              {options.investors.map((i) => <option key={i.investorId} value={i.investorId}>{i.name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-bodyText mb-1">Who pays garage &amp; fees on investor cars?</label>
            <select value={bearer} onChange={(e) => setBearer(e.target.value as 'COMPANY' | 'INVESTOR')} className="w-full px-3 py-2 bg-cardBg border border-borderSoft rounded text-bodyText">
              <option value="COMPANY">The company (default)</option>
              <option value="INVESTOR">The investor</option>
            </select>
            <p className="text-[11px] text-sidebarMuted mt-1">{bearer === 'COMPANY' ? 'The investor share is not reduced.' : 'Costs are taken off the investor share.'}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 mt-3 text-xs">
          {([['All time', 'all'], ['This year', 'year'], ['Last 90 days', 90], ['Last 30 days', 30]] as [string, number | 'year' | 'all'][]).map(([l, v]) => (
            <button key={l} onClick={() => preset(v)} className="px-3 py-1 border border-borderSoft rounded-full text-bodyText hover:bg-sidebarMuted/10">{l}</button>
          ))}
          {filtersChanged && (
            <button onClick={resetFilters} className="px-3 py-1 border border-red-300 rounded-full text-red-600 hover:bg-red-50 ml-auto">Reset filters</button>
          )}
        </div>
        <p className="text-[11px] text-sidebarMuted mt-3">
          Revenue = invoice lines by issue date, without VAT and deposits (voided invoices ignored). Expenses by the date incurred, maintenance by the date the work happened.
          Purchase cost is shown separately and is not part of the period&apos;s profit.
        </p>
      </SectionCard>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-borderSoft">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className={`px-4 py-2 text-sm font-medium rounded-t-lg ${tab === t.id ? 'bg-cardBg border border-b-0 border-borderSoft text-headingText' : 'text-sidebarMuted hover:text-headingText'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {loading && !data ? (
        <SectionCard><div className="py-12 text-center text-bodyText">Loading...</div></SectionCard>
      ) : error ? (
        <SectionCard><div className="py-12 text-center text-red-600">{error}</div></SectionCard>
      ) : data && (
        <>
          {missing > 0 && tab !== 'prices' && (
            <div className="rounded-lg border border-yellow-300 bg-yellow-50 text-yellow-900 text-sm px-4 py-3">
              {missing} vehicle{missing === 1 ? ' has' : 's have'} no purchase price yet, so purchase cost and &quot;recovered&quot; are incomplete.{' '}
              <button className="underline font-medium" onClick={() => setTab('prices')}>Enter purchase prices</button>
            </div>
          )}

          {/* OVERVIEW */}
          {tab === 'overview' && (
            <div className="space-y-6">
              <SectionCard>
                <h3 className="text-sm font-semibold text-headingText mb-3">Whole fleet ({data.fleet.vehicles} vehicles)</h3>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <Kpi label="Revenue (ex VAT)" value={aed(data.fleet.revenue)} hint={`VAT collected ${aed(data.fleet.vatCollected)} (not income)`} />
                  <Kpi label="Total expenses" value={aed(data.fleet.totalExpenses)} hint={`Garage ${aed(data.fleet.maintenance)} - Fees ${aed(data.fleet.taxesFees)} - Other ${aed(data.fleet.otherExpenses)}`} />
                  <Kpi label="Purchase cost / investment" value={invested(data.fleet)} hint="Shown separately, not in profit" />
                  <Kpi label="Company profit" value={aed(data.fleet.companyProfit)} tone={profitClass(data.fleet.companyProfit)} hint="Company cars + commission on investor cars, less expenses the company pays" />
                </div>
              </SectionCard>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <SectionCard>
                  <h3 className="text-sm font-semibold text-headingText mb-3">Company-owned ({data.company.vehicles} vehicles)</h3>
                  <div className="grid grid-cols-2 gap-3">
                    <Kpi label="Purchase cost" value={invested(data.company)} hint={data.company.purchaseMissing ? `${data.company.purchaseMissing} not entered` : undefined} />
                    <Kpi label="Revenue (ex VAT)" value={aed(data.company.revenue)} />
                    <Kpi label="Expenses" value={aed(data.company.totalExpenses)} />
                    <Kpi label="Net profit" value={aed(data.company.operatingProfit)} tone={profitClass(data.company.operatingProfit)} />
                  </div>
                </SectionCard>
                <SectionCard>
                  <h3 className="text-sm font-semibold text-headingText mb-3">Investor-owned ({data.investor.vehicles} vehicles, {data.investors.length} investors)</h3>
                  <div className="grid grid-cols-2 gap-3">
                    <Kpi label="Investment" value={invested(data.investor)} hint={data.investor.purchaseMissing ? `${data.investor.purchaseMissing} not entered` : undefined} />
                    <Kpi label="Revenue (ex VAT)" value={aed(data.investor.revenue)} />
                    <Kpi label="Company commission" value={aed(data.investor.commission)} />
                    <Kpi label="Investor share" value={aed(data.investor.investorShare)} />
                    <Kpi label="Expenses" value={aed(data.investor.totalExpenses)} hint={bearer === 'COMPANY' ? 'Paid by the company' : 'Charged to investors'} />
                    <Kpi label="Investor net profit" value={aed(data.investor.investorNetProfit)} tone={profitClass(data.investor.investorNetProfit)} />
                  </div>
                </SectionCard>
              </div>
            </div>
          )}

          {/* COMPANY VEHICLES */}
          {tab === 'company' && (
            <SectionCard>
              <div className="flex justify-between items-center mb-3"><h3 className="text-sm font-semibold text-headingText">Company-owned vehicles</h3><ExportLinks view="company" /></div>
              <div className="text-sm [&_td]:px-3 [&_td]:py-3 [&_th]:px-3 [&_th]:py-3 [&_td]:whitespace-nowrap"><Table stickyFirstColumn headers={['Vehicle', 'Purchase cost', 'Revenue', 'VAT', 'Garage', 'Taxes & fees', 'Other', 'Total expenses', 'Net profit', 'Recovered', '']}>
                {companyRows.map((r) => (
                  <TableRow key={r.vehicleId}>
                    <TableCell>{car(r)}</TableCell>
                    <TableCell><span className={r.purchaseCost == null ? 'text-sidebarMuted' : ''}>{aed(r.purchaseCost)}</span></TableCell>
                    <TableCell>{aed(r.revenue)}{r.revenueSource === 'BOOKINGS' && <span className="block text-[10px] text-sidebarMuted">from bookings (no invoice)</span>}</TableCell>
                    <TableCell>{aed(r.vatCollected)}</TableCell>
                    <TableCell>{aed(r.maintenance)}</TableCell>
                    <TableCell>{aed(r.taxesFees)}</TableCell>
                    <TableCell>{aed(r.otherExpenses)}</TableCell>
                    <TableCell>{aed(r.totalExpenses)}</TableCell>
                    <TableCell><span className={`font-semibold ${profitClass(r.operatingProfit)}`}>{aed(r.operatingProfit)}</span></TableCell>
                    <TableCell>{r.recoveredPercent == null ? '—' : `${r.recoveredPercent}%`}</TableCell>
                    <TableCell><Link className="text-xs underline text-bodyText" href={`/units/${r.vehicleId}/performance`}>P&amp;L</Link></TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell><b>TOTAL ({data.company.vehicles})</b></TableCell>
                  <TableCell><b>{invested(data.company)}</b></TableCell>
                  <TableCell><b>{aed(data.company.revenue)}</b></TableCell>
                  <TableCell><b>{aed(data.company.vatCollected)}</b></TableCell>
                  <TableCell><b>{aed(data.company.maintenance)}</b></TableCell>
                  <TableCell><b>{aed(data.company.taxesFees)}</b></TableCell>
                  <TableCell><b>{aed(data.company.otherExpenses)}</b></TableCell>
                  <TableCell><b>{aed(data.company.totalExpenses)}</b></TableCell>
                  <TableCell><b className={profitClass(data.company.operatingProfit)}>{aed(data.company.operatingProfit)}</b></TableCell>
                  <TableCell>{''}</TableCell><TableCell>{''}</TableCell>
                </TableRow>
              </Table></div>
              {companyRows.length === 0 && <p className="text-sm text-sidebarMuted mt-3">No company-owned vehicles match these filters.</p>}
              <p className="text-[11px] text-sidebarMuted mt-3">Recovered = all-time profit &divide; purchase price. A dash (&mdash;) means no purchase price has been entered for that car (see the Purchase prices tab).</p>
            </SectionCard>
          )}

          {/* INVESTOR VEHICLES */}
          {tab === 'investor' && (
            <SectionCard>
              <div className="flex justify-between items-center mb-3"><h3 className="text-sm font-semibold text-headingText">Investor-owned vehicles</h3><ExportLinks view="investor-vehicles" /></div>
              <div className="text-sm [&_td]:px-3 [&_td]:py-3 [&_th]:px-3 [&_th]:py-3 [&_td]:whitespace-nowrap"><Table stickyFirstColumn headers={['Vehicle', 'Investor', 'Comm.', 'Investment', 'Revenue', 'Expenses', 'Company commission', 'Investor share', 'Investor net', 'Company profit', 'Recovered']}>
                {investorRows.map((r) => (
                  <TableRow key={r.vehicleId}>
                    <TableCell>{car(r)}</TableCell>
                    <TableCell>{r.investorName || '—'}</TableCell>
                    <TableCell>{r.commissionPercent}%</TableCell>
                    <TableCell><span className={r.purchaseCost == null ? 'text-sidebarMuted' : ''}>{aed(r.purchaseCost)}</span></TableCell>
                    <TableCell>{aed(r.revenue)}</TableCell>
                    <TableCell>{aed(r.totalExpenses)}</TableCell>
                    <TableCell>{aed(r.commission)}</TableCell>
                    <TableCell>{aed(r.investorShare)}</TableCell>
                    <TableCell><span className={`font-semibold ${profitClass(r.investorNetProfit)}`}>{aed(r.investorNetProfit)}</span></TableCell>
                    <TableCell><span className={profitClass(r.companyProfit)}>{aed(r.companyProfit)}</span></TableCell>
                    <TableCell>{r.recoveredPercent == null ? '—' : `${r.recoveredPercent}%`}</TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell><b>TOTAL ({data.investor.vehicles})</b></TableCell><TableCell>{''}</TableCell><TableCell>{''}</TableCell>
                  <TableCell><b>{invested(data.investor)}</b></TableCell>
                  <TableCell><b>{aed(data.investor.revenue)}</b></TableCell>
                  <TableCell><b>{aed(data.investor.totalExpenses)}</b></TableCell>
                  <TableCell><b>{aed(data.investor.commission)}</b></TableCell>
                  <TableCell><b>{aed(data.investor.investorShare)}</b></TableCell>
                  <TableCell><b className={profitClass(data.investor.investorNetProfit)}>{aed(data.investor.investorNetProfit)}</b></TableCell>
                  <TableCell><b className={profitClass(data.investor.companyProfit)}>{aed(data.investor.companyProfit)}</b></TableCell>
                  <TableCell>{''}</TableCell>
                </TableRow>
              </Table></div>
              {investorRows.length === 0 && <p className="text-sm text-sidebarMuted mt-3">No investor-owned vehicles match these filters.</p>}
              <p className="text-[11px] text-sidebarMuted mt-3">Recovered = the investor&apos;s all-time net profit &divide; the amount invested. A dash (&mdash;) means no purchase price has been entered for that car.</p>
            </SectionCard>
          )}

          {/* INVESTORS */}
          {tab === 'investors' && (
            <SectionCard>
              <div className="flex justify-between items-center mb-3"><h3 className="text-sm font-semibold text-headingText">Investor-wise financial summary</h3><ExportLinks view="investors" /></div>
              <div className="text-sm [&_td]:px-3 [&_td]:py-3 [&_th]:px-3 [&_th]:py-3 [&_td]:whitespace-nowrap"><Table stickyFirstColumn headers={['Investor', 'Comm.', 'Cars', 'Investment', 'Revenue', 'Expenses', 'Company commission', 'Investor share', 'Investor net', 'Payouts paid', 'Balance', '']}>
                {data.investors.map((i) => (
                  <TableRow key={i.investorId}>
                    <TableCell>{i.name}</TableCell>
                    <TableCell>{i.commissionPercent}%</TableCell>
                    <TableCell>{i.vehicles}</TableCell>
                    <TableCell>{i.investmentMissing >= i.vehicles ? 'not entered' : aed(i.investment)}{i.investmentMissing > 0 && i.investmentMissing < i.vehicles && <span className="block text-[10px] text-sidebarMuted">{i.investmentMissing} not entered</span>}</TableCell>
                    <TableCell>{aed(i.revenue)}</TableCell>
                    <TableCell>{aed(i.totalExpenses)}</TableCell>
                    <TableCell>{aed(i.commission)}</TableCell>
                    <TableCell>{aed(i.investorShare)}</TableCell>
                    <TableCell><span className={`font-semibold ${profitClass(i.investorNetProfit)}`}>{aed(i.investorNetProfit)}</span></TableCell>
                    <TableCell>{aed(i.payoutsPaid)}{i.payoutsPending > 0 && <span className="block text-[10px] text-sidebarMuted">{aed(i.payoutsPending)} pending</span>}</TableCell>
                    <TableCell>{aed(i.balance)}</TableCell>
                    <TableCell><Link className="inline-block px-3 py-1 text-xs bg-red-600 text-white rounded hover:opacity-90 whitespace-nowrap" href={statementHref(i.investorId)}>Open statement</Link></TableCell>
                  </TableRow>
                ))}
              </Table></div>
              {data.investors.length === 0 && <p className="text-sm text-sidebarMuted mt-3">No investors match these filters.</p>}
              <p className="text-[11px] text-sidebarMuted mt-3">Balance = investor share earned in the period minus payouts already marked Paid. Payouts are the investor&apos;s share leaving the company, so they are not deducted again from profit.</p>
            </SectionCard>
          )}

          {/* PURCHASE PRICES */}
          {tab === 'prices' && (
            <SectionCard>
              <h3 className="text-sm font-semibold text-headingText mb-1">Purchase prices</h3>
              <p className="text-xs text-sidebarMuted mb-3">What the company paid for each company car, or what the investor put in for an investor car. Only Super Admin, Admin and Finance see this. Leave empty if unknown.</p>
              <div className="text-sm [&_td]:px-3 [&_td]:py-3 [&_th]:px-3 [&_th]:py-3 [&_td]:whitespace-nowrap"><Table stickyFirstColumn headers={['Vehicle', 'Owner', 'Purchase price (AED)', 'Purchase date', 'Source', '']}>
                {[...data.rows].sort((a, b) => Number(a.purchaseCost != null) - Number(b.purchaseCost != null)).map((r) => {
                  const e = edits[r.vehicleId]
                  const priceVal = e?.price ?? (r.purchaseCost != null ? String(r.purchaseCost) : '')
                  const dateVal = e?.date ?? (r.purchaseDate ? r.purchaseDate.slice(0, 10) : '')
                  return (
                    <TableRow key={r.vehicleId}>
                      <TableCell>{car(r)}</TableCell>
                      <TableCell>{r.ownershipType === 'COMPANY' ? 'Company' : r.investorName || 'Investor'}</TableCell>
                      <TableCell><input type="number" min="0" step="0.01" value={priceVal} placeholder="not entered"
                        onChange={(ev) => setEdits((p) => ({ ...p, [r.vehicleId]: { price: ev.target.value, date: p[r.vehicleId]?.date ?? dateVal } }))}
                        className="w-40 px-2 py-1 bg-cardBg border border-borderSoft rounded text-bodyText" /></TableCell>
                      <TableCell><input type="date" value={dateVal}
                        onChange={(ev) => setEdits((p) => ({ ...p, [r.vehicleId]: { price: p[r.vehicleId]?.price ?? priceVal, date: ev.target.value } }))}
                        className="px-2 py-1 bg-cardBg border border-borderSoft rounded text-bodyText" /></TableCell>
                      <TableCell><span className="text-xs text-sidebarMuted">{r.purchaseSource === 'VEHICLE' ? 'entered here' : r.purchaseSource === 'EXPENSE' ? 'from a Vehicle Purchase expense' : '—'}</span></TableCell>
                      <TableCell>{e && <button onClick={() => savePrice(r)} disabled={savingId === r.vehicleId} className="px-3 py-1 text-xs bg-red-600 text-white rounded hover:opacity-90 disabled:opacity-50">{savingId === r.vehicleId ? 'Saving...' : 'Save'}</button>}</TableCell>
                    </TableRow>
                  )
                })}
              </Table></div>
            </SectionCard>
          )}
        </>
      )}
    </div>
  )
}

export default function FleetProfitabilityPage() {
  return (
    <Suspense fallback={<div className="py-12 text-center text-bodyText">Loading...</div>}>
      <FleetProfitabilityInner />
    </Suspense>
  )
}
