import { getServerSession } from 'next-auth';
import { readJsonObject } from '@/lib/utils/apiErrors'
import { authOptions } from '@/lib/authOptions';
import { getCurrentUser, hasRole } from '@/lib/auth';
import connectDB from '@/lib/db';
import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import LedgerEntry from '@/lib/models/LedgerEntry';
import Expense from '@/lib/models/Expense';
import ExpenseCategory from '@/lib/models/ExpenseCategory';
import { recomputeLedgerRunningBalances } from '@/lib/ledger/recomputeBalances';
import { escapeRegex } from '@/lib/utils/escapeRegex';
import { parseStrictDate } from '@/lib/utils/strictDate';
import { invalidateFinancialCache } from '@/lib/cache/cacheUtils';

/** Largest single manual entry (AED). Stops a typo such as an extra zero run wrecking the balance. */
const MAX_AMOUNT = 100_000_000;

export async function POST(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    // Changing the ledger is a finance action: only these roles may do it
    // (everyone else is refused, whatever else they can see).
    const ledgerUser = await getCurrentUser();
    if (!hasRole(ledgerUser, ['SUPER_ADMIN', 'ADMIN', 'FINANCE'])) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    await connectDB();

    const body = await readJsonObject(request);
    const { date, entryType, direction, amount, description, category, categoryId, accountLabel, note, vehicleId } = body;

    if (!date) return NextResponse.json({ error: 'Date is required' }, { status: 400 });
    if (!entryType) return NextResponse.json({ error: 'Entry type is required' }, { status: 400 });
    if (!direction) return NextResponse.json({ error: 'Direction is required' }, { status: 400 });
    if (direction !== 'CREDIT' && direction !== 'DEBIT')
      return NextResponse.json({ error: 'Direction must be CREDIT or DEBIT' }, { status: 400 });
    const rawAmount = Number(amount);
    if (!Number.isFinite(rawAmount) || rawAmount <= 0)
      return NextResponse.json({ error: 'Valid amount required' }, { status: 400 });
    if (rawAmount > MAX_AMOUNT)
      return NextResponse.json(
        { error: `Amount is too large (maximum AED ${MAX_AMOUNT.toLocaleString('en-AE')} per entry)` },
        { status: 400 }
      );
    if (!description?.trim())
      return NextResponse.json({ error: 'Description required' }, { status: 400 });

    // A date that does not exist (30 Feb) is refused, never silently moved to another day
    const entryDate = parseStrictDate(date);
    if (!entryDate)
      return NextResponse.json({ error: 'Invalid date. Use a real date in the format YYYY-MM-DD.' }, { status: 400 });

    // ── ENFORCE DIRECTION RULES ────────────────────────────────────────────
    // Fines and expenses MUST be DEBIT regardless of what was sent
    const debitTypes = [
      'EXPENSE_PAID', 'RECURRING_EXPENSE', 'VEHICLE_MAINTENANCE',
      'FUEL_EXPENSE', 'INSURANCE_PREMIUM', 'REGISTRATION_FEE',
      'VENDOR_PAYMENT', 'MISCELLANEOUS_OUT', 'BANK_WITHDRAWAL',
      'LOAN_REPAYMENT', 'FINE_PAID', 'FINE_COLLECTED', 'FINE',
    ];
    const enforcedDirection = debitTypes.includes(entryType) ? 'DEBIT' : direction;

    const numAmount = Math.round(rawAmount * 100) / 100;

    // ── A DEBIT IS A REAL EXPENSE: it must also exist in the Expenses module ──
    // The Expenses module needs a category record, so the category must be chosen from the list.
    // If the expense cannot be saved, nothing is saved and the user is told why (it used to fail
    // silently and still say "recorded").
    let expenseId: any = null;
    let ledgerCategory: string = category || String(entryType).replace(/_/g, ' ');
    if (enforcedDirection === 'DEBIT') {
      let categoryDoc: any = null;
      if (categoryId && mongoose.Types.ObjectId.isValid(String(categoryId))) {
        categoryDoc = await ExpenseCategory.findById(categoryId).lean();
      } else if (category && String(category).trim()) {
        categoryDoc = await ExpenseCategory.findOne({
          name: { $regex: `^${escapeRegex(String(category).trim())}$`, $options: 'i' },
          isActive: true,
        }).lean();
      }
      if (!categoryDoc) {
        return NextResponse.json({ error: 'Please choose an expense category from the list' }, { status: 400 });
      }
      // Same rules as the Expenses module itself
      if (categoryDoc.code === 'SALARIES' || categoryDoc.code === 'INVESTOR_PAYOUTS') {
        return NextResponse.json(
          { error: `"${categoryDoc.name}" expenses are created in their own module, not here. Please pick another category.` },
          { status: 400 }
        );
      }
      if (categoryDoc.code === 'VEHICLE_PURCHASE' && !vehicleId) {
        return NextResponse.json(
          { error: 'Vehicle purchases must be recorded in the Expenses module (a vehicle must be selected). Please pick another category.' },
          { status: 400 }
        );
      }

      const exp = await Expense.create({
        category: categoryDoc._id,
        description: description.trim(),
        amount: numAmount,
        currency: 'AED',
        dateIncurred: entryDate,
        createdBy: (ledgerUser as any)._id,
        ...(vehicleId ? { vehicle: vehicleId } : {}),
      });
      expenseId = exp._id;
      ledgerCategory = categoryDoc.name;
    }

    // ── CREATE LEDGER ENTRY ────────────────────────────────────────────────
    let entry: any;
    try {
      entry = await LedgerEntry.create({
        date: entryDate,
        entryType,
        direction: enforcedDirection, // use enforced direction
        amount: numAmount,
        currency: 'AED',
        description: description.trim(),
        category: ledgerCategory,
        accountLabel: accountLabel || 'Cash',
        accountType: String(accountLabel || '').toLowerCase().includes('bank') ? 'BANK' : 'CASH',
        note: note || '',
        // Always tag manual rows as manual so we can keep them even if we purge/sync system-generated rows.
        referenceModel: enforcedDirection === 'DEBIT' ? 'ManualExpense' : 'ManualIncome',
        referenceId: expenseId ?? undefined,
        isVoided: false,
        isReconciled: false,
        ...(vehicleId ? { vehicleId } : {}),
      });
    } catch (ledgerError) {
      // Never leave an expense behind that has no ledger row
      if (expenseId) await Expense.deleteOne({ _id: expenseId }).catch(() => {});
      throw ledgerError;
    }

    await recomputeLedgerRunningBalances();
    // The balance after the newest entry = the ledger's current balance
    const last = await LedgerEntry.findOne({ isVoided: { $ne: true } })
      .sort({ date: -1, createdAt: -1, _id: -1 })
      .select('runningBalance')
      .lean();
    if (expenseId) invalidateFinancialCache();

    return NextResponse.json({
      success: true,
      ledgerEntry: entry,
      expenseId,
      newBalance: Math.round(Number((last as any)?.runningBalance ?? 0) * 100) / 100,
      direction: enforcedDirection,
      message: enforcedDirection === 'DEBIT'
        ? `Expense of AED ${numAmount} recorded as Debit (also added to Expenses)`
        : `Income of AED ${numAmount} recorded as Credit`,
    });

  } catch (error) {
    console.error('[POST /api/ledger/manual]', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
