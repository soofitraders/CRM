/**
 * Revenue of one invoice BEFORE VAT.
 *
 * VAT belongs to the government and the refundable deposit is not income, so neither is
 * counted: the result is every invoice line except a deposit line. Invoices without lines
 * fall back to the stored subtotal. Used by every report that must agree with Fleet Profitability.
 */
export function invoiceRevenueBeforeVat(invoice: { items?: Array<{ label?: string; amount?: number }>; subtotal?: number } | null | undefined): number {
  const lines = Array.isArray(invoice?.items) ? invoice!.items! : []
  if (lines.length === 0) return Number(invoice?.subtotal) || 0
  return lines
    .filter((l) => !String(l?.label ?? '').toLowerCase().includes('deposit'))
    .reduce((sum, l) => sum + (Number(l?.amount) || 0), 0)
}
