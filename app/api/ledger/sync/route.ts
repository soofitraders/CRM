import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/authOptions';
import { getCurrentUser, hasRole } from '@/lib/auth';
import connectDB from '@/lib/db';
import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import LedgerEntry from '@/lib/models/LedgerEntry';
import { LEDGER_PAYMENT_FILTER, paymentToLedgerData } from '@/lib/ledger/paymentRows';
import { desiredInvoiceRows } from '@/lib/ledger/invoiceRows';

// ─── SAFE HELPERS ─────────────────────────────────────────────────────────
const n = (v: any) => { const x = Number(v); return isNaN(x) ? 0 : x; };
const d = (v: any) => { if (!v) return new Date(); const x = new Date(v); return isNaN(x.getTime()) ? new Date() : x; };
const s = (v: any, fb = '') => {
  if (!v) return fb;
  if (typeof v === 'object' && !Array.isArray(v)) return String(v.name ?? v.title ?? v.label ?? fb);
  return String(v);
};
const f = (obj: any, ...keys: string[]) => {
  for (const k of keys) if (obj[k] !== undefined && obj[k] !== null) return obj[k];
  return null;
};

// ─── DROP BAD INDEXES ─────────────────────────────────────────────────────
async function fixIndexes() {
  try {
    const col = mongoose.connection.collection('ledgerentries');
    const indexes = await col.indexes();
    for (const idx of indexes) {
      if (idx.unique && (idx as any).key?.referenceModel && (idx as any).key?.referenceId && (idx as any).key?.entryType) {
        await col.dropIndex(idx.name as string).catch(() => {});
        console.log('[SYNC] Dropped bad unique index:', idx.name);
      }
    }
    await col.createIndex(
      { referenceModel: 1, referenceId: 1, entryType: 1 },
      { unique: false, background: true }
    ).catch(() => {});
  } catch (e) { console.log('[SYNC] Index fix warning:', e); }
}

// ─── REMOVE DUPLICATE ENTRIES ─────────────────────────────────────────────
async function removeDuplicates() {
  try {
    const col = mongoose.connection.collection('ledgerentries');
    const all = await col.find({}).sort({ createdAt: 1 }).toArray();
    const seen = new Map<string, any>();
    const toDelete: any[] = [];
    for (const doc of all) {
      // Only system rows (payments / invoices) can be duplicates of each other. Manual entries are
      // typed by a person: two entries with the same type, amount and day are both real.
      if (!doc.referenceId || doc.isVoided || ['ManualExpense', 'ManualIncome'].includes(doc.referenceModel)) continue;
      const key = [
        doc.referenceModel, doc.referenceId?.toString(),
        doc.entryType, doc.amount,
        new Date(doc.date as any).toISOString().split('T')[0],
      ].join('|');
      if (seen.has(key)) toDelete.push(doc._id);
      else seen.set(key, doc._id);
    }
    if (toDelete.length > 0) {
      await col.deleteMany({ _id: { $in: toDelete } });
      console.log(`[SYNC] Removed ${toDelete.length} duplicates`);
    }
    return toDelete.length;
  } catch (e) { console.log('[SYNC] Duplicate removal warning:', e); return 0; }
}

// ─── WHICH ROWS SYNC CLEARS ───────────────────────────────────────────────
// Per business rule:
// - Debits (expenses) should ONLY appear if added via Manual Entry form.
// - Credits should ONLY appear for payments that are actually paid/success.
//
// So Sync removes (voided rows are never touched, and neither are rows typed in by hand):
// - any DEBIT rows that are not manual
// - invoice receivables / partials (unpaid/pending should not show)
// - any non-payment credits (salary, investor payouts, deposits, etc.)
// Rows that came from a PAID invoice are NOT removed here: they are updated in place further down
// (same row, same ID, same Reconciled tick), and only removed if their invoice no longer qualifies.
const MANUAL_MODELS = ['ManualExpense', 'ManualIncome'];
const PURGE_FILTER = {
  isVoided: { $ne: true },
  $or: [
    // Keep only manual debits
    { direction: 'DEBIT', referenceModel: { $nin: ['ManualExpense'] } },

    // Remove invoice-related rows that are not a paid invoice (a manual income entry that merely
    // uses one of these types is the user's own entry and is kept)
    {
      entryType: { $in: ['INVOICE_RECEIVABLE', 'INVOICE_PARTIAL', 'PARTIAL_PAYMENT'] },
      referenceModel: { $nin: MANUAL_MODELS },
    },
    { entryType: 'INVOICE_PAYMENT', referenceModel: { $nin: [...MANUAL_MODELS, 'Invoice'] } },

    // Remove other system credits so ledger credits only represent paid payments (but keep manual income)
    {
      direction: 'CREDIT',
      referenceModel: { $nin: ['ManualIncome', 'Invoice'] },
      entryType: { $nin: ['BOOKING_PAYMENT', 'SECURITY_DEPOSIT'] },
    },
  ],
};

// Rows from an invoice that is no longer a qualifying PAID invoice
const staleInvoiceFilter = (validInvoiceIds: any[]) => ({
  referenceModel: 'Invoice',
  isVoided: { $ne: true },
  referenceId: { $nin: validInvoiceIds },
});

// ─── UPSERT HELPER ────────────────────────────────────────────────────────
async function upsert(refModel: string, refId: any, type: string, data: Record<string, any>) {
  try {
    const dateObj = d(data.date);
    const dayStart = new Date(dateObj); dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(dateObj); dayEnd.setHours(23, 59, 59, 999);
    const existing = await LedgerEntry.findOne({
      referenceModel: refModel,
      referenceId: refId,
      entryType: type,
      amount: data.amount,
      date: { $gte: dayStart, $lte: dayEnd },
    });
    if (existing) {
      // Refresh the details, but never overwrite the Reconciled tick someone set
      const { isReconciled: _keepTick, ...refresh } = data;
      await LedgerEntry.findByIdAndUpdate(existing._id, {
        $set: { ...refresh, referenceModel: refModel, referenceId: refId, entryType: type, currency: 'AED', isVoided: false },
      });
    } else {
      await LedgerEntry.create({
        ...data, referenceModel: refModel, referenceId: refId, entryType: type, currency: 'AED', isVoided: false,
      });
    }
    return true;
  } catch (e: any) {
    if (e?.code !== 11000) console.error(`[SYNC] Upsert error ${refModel}:`, e?.message);
    return false;
  }
}

export async function POST(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    // Rebuilding the ledger is a finance action: only these roles may run it.
    const ledgerUser = await getCurrentUser();
    if (!hasRole(ledgerUser, ['SUPER_ADMIN', 'ADMIN', 'FINANCE'])) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    await connectDB();

    const params = new URL(request.url).searchParams;

    // Preview only: say what a real Sync would do, and change nothing.
    if (params.get('dryRun') === '1') {
      const invoiceRows = await desiredInvoiceRows();
      const validIds = invoiceRows.map((r) => r.id);
      const [purgeCount, staleCount, existingInvoiceRows] = await Promise.all([
        LedgerEntry.countDocuments(PURGE_FILTER),
        LedgerEntry.countDocuments(staleInvoiceFilter(validIds)),
        LedgerEntry.countDocuments({ referenceModel: 'Invoice', isVoided: { $ne: true }, referenceId: { $in: validIds } }),
      ]);
      return NextResponse.json({
        dryRun: true,
        willRemove: purgeCount + staleCount, // deleted for good
        willRefresh: existingInvoiceRows, // paid-invoice rows already in the ledger: updated in place, nothing lost
        willAdd: Math.max(0, invoiceRows.length - existingInvoiceRows), // paid invoices not in the ledger yet
      });
    }

    // A real Sync deletes rows. The page asks the user first and then sends confirm=1; any other
    // caller must say so explicitly too, so it can never be triggered by accident.
    if (params.get('confirm') !== '1') {
      return NextResponse.json(
        {
          error:
            'Sync permanently removes some ledger rows. Preview it first with ?dryRun=1, then repeat the request with ?confirm=1.',
          requiresConfirm: true,
        },
        { status: 400 }
      );
    }

    // Fix indexes and duplicates first
    await fixIndexes();
    const removedDups = await removeDuplicates();

    // ── FIX EXISTING WRONG DIRECTION ENTRIES ──────────────────────────────
    // DEBIT: ONLY fines and expenses
    await LedgerEntry.updateMany(
      { entryType: { $in: [
        'FINE_COLLECTED', 'FINE_PAID', 'FINE',
        'EXPENSE_PAID', 'RECURRING_EXPENSE', 'VEHICLE_MAINTENANCE',
        'FUEL_EXPENSE', 'INSURANCE_PREMIUM', 'REGISTRATION_FEE',
        'VENDOR_PAYMENT', 'MISCELLANEOUS_OUT', 'BANK_WITHDRAWAL',
        'LOAN_REPAYMENT',
      ]}},
      { $set: { direction: 'DEBIT' } }
    );

    // CREDIT: Everything else
    await LedgerEntry.updateMany(
      { entryType: { $in: [
        'BOOKING_PAYMENT', 'PARTIAL_PAYMENT', 'ADVANCE_PAYMENT',
        'SECURITY_DEPOSIT', 'SECURITY_DEPOSIT_REFUND', 'LATE_FEE',
        'DAMAGE_CHARGE', 'SALARY_PAID', 'INVESTOR_PAYOUT',
        'INVESTOR_CAPITAL_IN', 'BANK_DEPOSIT', 'BANK_TRANSFER_IN',
        'LOAN_RECEIVED', 'MISCELLANEOUS_IN', 'INSURANCE_CLAIM',
        'INVOICE_PAYMENT', 'INVOICE_PARTIAL', 'INVOICE_RECEIVABLE',
      ]}},
      { $set: { direction: 'CREDIT' } }
    );

    // Fix PKR → AED
    await LedgerEntry.updateMany({ currency: 'PKR' }, { $set: { currency: 'AED' } });
    console.log('[SYNC] Direction and currency corrections applied');

    // ── PURGE SYSTEM-GENERATED EXPENSE/INVOICE ROWS ────────────────────────
    // Per business rule:
    // - Debits (expenses) should ONLY appear if added via Manual Entry form.
    // - Credits should ONLY appear for payments that are actually paid/success.
    //
    // So we remove:
    // - any DEBIT rows that are not manual
    // - invoice receivables / partials / invoice totals (unpaid/pending should not show)
    // - any non-payment credits (salary, investor payouts, deposits, etc.)
    const purgeResult = await LedgerEntry.deleteMany(PURGE_FILTER);
    let removedRows = purgeResult.deletedCount ?? 0;

    let synced = 0, skipped = 0;
    const errors: string[] = [];

    const track = async (refModel: string, refId: any, type: string, data: Record<string, any>) => {
      const ok = await upsert(refModel, refId, type, data);
      if (ok) synced++; else skipped++;
    };

    // ══════════════════════════════════════════════════════════════════════
    // 5. PAYMENTS → CREDIT
    // Rule: ONLY include payments that are actually PAID/SUCCESS in system.
    // ══════════════════════════════════════════════════════════════════════
    try {
      const Payment = (await import('@/lib/models/Payment')).default;
      // Payments recorded by "Mark invoice as paid" carry an `invoice` link. Those are
      // already shown through their PAID invoice (section 6), so skip them here to
      // avoid counting the same money twice.
      const docs = await Payment.find(LEDGER_PAYMENT_FILTER).lean();
      console.log(`[SYNC] Payments (SUCCESS only, not invoice-linked): ${docs.length}`);
      for (const doc of docs) {
        const { entryType, data } = paymentToLedgerData(doc);
        await track('Payment', (doc as any)._id, entryType, data);
      }
    } catch (e) { errors.push(`Payment: ${e}`); }
    
    // ══════════════════════════════════════════════════════════════════════
    // 6. PAID INVOICES → CREDIT
    // Rule: show ONLY invoices that are PAID (no receivables, no partials).
    // Existing rows are updated IN PLACE (same row and ID; date, Reconciled tick and who recorded it
    // are kept). Missing rows are added. Rows whose invoice no longer qualifies are removed.
    // ══════════════════════════════════════════════════════════════════════
    try {
      const invoiceRows = await desiredInvoiceRows();
      console.log(`[SYNC] Invoices (PAID only): ${invoiceRows.length}`);
      for (const { id, data } of invoiceRows) {
        try {
          const rows = await LedgerEntry.find({ referenceModel: 'Invoice', referenceId: id, entryType: 'INVOICE_PAYMENT' })
            .sort({ createdAt: 1, _id: 1 })
            .select('_id');
          if (rows.length === 0) {
            await LedgerEntry.create({
              ...data, referenceModel: 'Invoice', referenceId: id, entryType: 'INVOICE_PAYMENT', currency: 'AED', isVoided: false,
            });
          } else {
            const { amount, description, category, accountLabel, accountType, bookingId } = data;
            await LedgerEntry.updateOne(
              { _id: rows[0]._id },
              { $set: { amount, description, category, accountLabel, accountType, bookingId, direction: 'CREDIT', currency: 'AED', isVoided: false } }
            );
            if (rows.length > 1) {
              const extra = await LedgerEntry.deleteMany({ _id: { $in: rows.slice(1).map((r: any) => r._id) } });
              removedRows += extra.deletedCount ?? 0; // a duplicate row for the same invoice
            }
          }
          synced++;
        } catch (rowError) { skipped++; errors.push(`Invoice row: ${rowError}`); }
      }
      const stale = await LedgerEntry.deleteMany(staleInvoiceFilter(invoiceRows.map((r) => r.id)));
      removedRows += stale.deletedCount ?? 0;
    } catch (e) { errors.push(`Invoice(PAID): ${e}`); }

    // NOTE: We intentionally do NOT sync expenses/fines/maintenance/salaries/receivables here
    // because the ledger view should only show:
    // - manual debits (from Manual Entry form)
    // - successful paid payments (credits)
    // - paid invoices (credits)

    // ══════════════════════════════════════════════════════════════════════
    // RECOMPUTE RUNNING BALANCE
    // ══════════════════════════════════════════════════════════════════════
    try {
      const all = await LedgerEntry.find({ isVoided: { $ne: true } })
        .sort({ date: 1, createdAt: 1 }).select('_id direction amount').lean();
      let balance = 0;
      const ops = all.map((e: any) => {
        balance += e.direction === 'CREDIT' ? n(e.amount) : -n(e.amount);
        return {
          updateOne: {
            filter: { _id: e._id },
            update: { $set: { runningBalance: Math.round(balance * 100) / 100 } },
          },
        };
      });
      if (ops.length > 0) await LedgerEntry.bulkWrite(ops, { ordered: false });
      console.log(`[SYNC] Running balance updated for ${ops.length} entries`);
    } catch (e) { errors.push(`Balance recompute: ${e}`); }

    const totalInDB = await LedgerEntry.countDocuments();

    return NextResponse.json({
      success: true,
      synced,
      skipped,
      totalInDB,
      removedDuplicates: removedDups,
      removedRows,
      errors: errors.slice(0, 15),
    });

  } catch (error) {
    console.error('[SYNC] Fatal:', error);
    return NextResponse.json({ error: 'Sync failed', details: String(error) }, { status: 500 });
  }
}
