'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { COMPANY_SHORT_NAME } from '@/lib/constants/brand'

/**
 * Sets the browser tab title for each screen ("Bookings | APEX Ride Car Rental"), so several
 * CRM tabs can be told apart. "[id]" stands for any record id. A screen that is not listed
 * keeps the default title.
 */
const PAGE_TITLES: [string, string][] = [
  ['/', 'Dashboard'],
  ['/dashboard', 'Dashboard'],
  ['/bookings', 'Bookings'],
  ['/bookings/new', 'New Booking'],
  ['/bookings/[id]', 'Edit Booking'],
  ['/clients', 'Clients'],
  ['/clients/new', 'New Client'],
  ['/clients/[id]', 'Client Details'],
  ['/units', 'Units (Fleet)'],
  ['/units/new', 'New Vehicle'],
  ['/units/[id]', 'Vehicle Details'],
  ['/units/[id]/performance', 'Vehicle Performance'],
  ['/investors', 'Investors'],
  ['/investors/new', 'New Investor'],
  ['/investors/[id]', 'Investor Details'],
  ['/maintenance', 'Vehicle Maintenance'],
  ['/ledger', 'General Ledger'],
  ['/financials', 'Financial Overview'],
  ['/financials/reports', 'Reports'],
  ['/financials/export-logs', 'Export Logs'],
  ['/financials/invoices/[id]', 'Invoice'],
  ['/financials/management/expenses', 'Expenses'],
  ['/financials/management/recurring-expenses', 'Recurring Expenses'],
  ['/financials/management/salaries', 'Salaries'],
  ['/financials/management/partners', 'Partners'],
  ['/financials/management/partners/[id]', 'Partner Details'],
  ['/financials/management/investor-payouts', 'Investor Payouts'],
  ['/financials/management/investor-payouts/new', 'New Investor Payout'],
  ['/financials/management/investor-payouts/[id]', 'Investor Payout'],
  ['/financials/management/investor-reports', 'Investor Reports'],
  ['/financials/management/profit-and-loss', 'P&L Reports'],
  ['/financials/management/fleet-profitability', 'Fleet Profitability'],
  ['/financials/management/fleet-profitability/investor/[id]', 'Investor Profitability'],
  ['/users', 'Manage Users'],
  ['/roles', 'Role Management'],
  ['/settings', 'System Settings'],
  ['/settings/permissions', 'Permissions'],
  ['/settings/roles', 'Role Management'],
  ['/support', 'Support'],
]

const MATCHERS = PAGE_TITLES.map(([pattern, title]) => ({
  title,
  regex: new RegExp('^' + pattern.replace(/\[id\]/g, '[^/]+') + '/?$'),
}))

export function pageTitleFor(pathname: string): string | null {
  return MATCHERS.find((m) => m.regex.test(pathname))?.title ?? null
}

export default function PageTitle() {
  const pathname = usePathname()

  useEffect(() => {
    const page = pageTitleFor(pathname || '')
    if (!page) return
    const wanted = `${page} | ${COMPANY_SHORT_NAME}`
    const apply = () => {
      if (document.title !== wanted) document.title = wanted
    }
    apply()

    // Next puts the default title back a moment after a client-side navigation (and again
    // when a screen finishes loading), so keep this screen's title in place while it is open.
    const observer = new MutationObserver(apply)
    observer.observe(document.head, { childList: true, subtree: true, characterData: true })
    return () => observer.disconnect()
  }, [pathname])

  return null
}
