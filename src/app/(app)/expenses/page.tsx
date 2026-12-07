import { getServerSession } from 'next-auth';
import { prisma } from '@/lib/prisma';
import { authOptions } from '@/lib/auth';
import { canEditModule } from '@/lib/edit-permissions-constants';
import { formatMoney } from '@/lib/money';
import { formatDate } from '@/lib/format-date';
import QuickAddButton from '@/components/shared/quick-add-button';
import QuickEditButton from '@/components/shared/quick-edit-button';
import DownloadExpensePdfButton from '@/components/expenses/download-expense-pdf-button';
import SortTable from '@/components/shared/sort-table';

const METHODS = ['CASH', 'CARD', 'BANK_TRANSFER', 'CHEQUE', 'OTHER'];

function toDateInput(d: Date) {
  return d.toISOString().slice(0, 10);
}

export default async function ExpensesPage() {
  const [expenses, settings, accounts, suppliers, session, banks] = await Promise.all([
    prisma.expense.findMany({ orderBy: { date: 'desc' }, take: 200, include: { account: true, supplier: true, bankAccount: true } }),
    prisma.appSettings.findUnique({ where: { id: 1 } }),
    prisma.account.findMany({ where: { type: 'EXPENSE', isActive: true }, orderBy: { name: 'asc' } }),
    prisma.supplier.findMany({ where: { deletedAt: null, active: true }, orderBy: { displayName: 'asc' } }),
    getServerSession(authOptions),
    prisma.bankAccount.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  ]);
  const currency = settings?.currencyCode ?? 'SCR';
  const total = expenses.reduce((s, e) => s + Number(e.amount), 0);
  const isAdmin = session?.user.role === 'ADMIN';
  const canEdit = canEditModule('expenseTransactions', isAdmin, session?.user.editModules);
  const accountOptions = accounts.map((a) => ({ value: a.id, label: a.code ? `${a.code} — ${a.name}` : a.name }));
  const bankOptions = banks.map((b) => ({ value: b.id, label: b.name }));
  const supplierOptions = [{ value: '', label: '— No supplier —' }, ...suppliers.map((s) => ({ value: s.id, label: s.displayName }))];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-ink-900">Expense Transactions</h1>
          <p className="text-sm text-slate-500">One-off, already-paid business expenses (fuel, supplies, rent, etc.)</p>
        </div>
        <QuickAddButton
          label="+ New Expense"
          title="New Expense"
          apiUrl="/api/expenses"
          fields={[
            { key: 'accountId', label: 'Chart of Accounts Category', required: true, type: 'select', options: accountOptions },
            { key: 'supplierId', label: 'Supplier (optional)', type: 'select', options: supplierOptions },
            { key: 'vendor', label: 'Vendor name (if no supplier record)' },
            { key: 'description', label: 'Description' },
            { key: 'amount', label: `Amount (${currency})`, type: 'number', step: '0.01', required: true },
            {
              key: 'method',
              label: 'Payment Method',
              type: 'select',
              options: METHODS.map((m) => ({ value: m, label: m.replace('_', ' ') })),
              defaultValue: 'BANK_TRANSFER',
            },
            { key: 'bankAccountId', label: 'Paid from', required: true, type: 'select', options: bankOptions },
            { key: 'date', label: 'Date', type: 'date' },
            { key: 'reference', label: 'Reference #' },
          ]}
        />
      </div>

      <div className="card p-4">
        <p className="text-xs uppercase text-slate-500">Total (last 200)</p>
        <p className="text-2xl font-semibold text-ink-900">{formatMoney(total, currency)}</p>
      </div>

      <div className="card overflow-x-auto">
        <SortTable className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs uppercase text-slate-500">
              <th className="px-4 py-3">Expense No.</th>
              <th className="px-4 py-3">Date</th>
              <th className="px-4 py-3">Account</th>
              <th className="px-4 py-3">Supplier / Vendor</th>
              <th className="px-4 py-3">Description</th>
              <th className="px-4 py-3">Method</th>
              <th className="px-4 py-3">Paid from</th>
              <th className="px-4 py-3 text-right">Amount</th>
              <th className="px-4 py-3"></th>
              {canEdit && <th className="px-4 py-3"></th>}
            </tr>
          </thead>
          <tbody>
            {expenses.map((e) => (
              <tr key={e.id} className="border-b border-slate-50 hover:bg-slate-50">
                <td className="px-4 py-3 font-mono text-xs text-slate-500">{e.expenseNumber ?? '—'}</td>
                <td className="px-4 py-3 text-slate-500">{formatDate(e.date)}</td>
                <td className="px-4 py-3 font-medium text-ink-900">{e.account?.name ?? e.category}</td>
                <td className="px-4 py-3 text-slate-500">{e.supplier?.displayName ?? e.vendor ?? '—'}</td>
                <td className="px-4 py-3 text-slate-500">{e.description ?? '—'}</td>
                <td className="px-4 py-3 text-slate-500">{e.method.replace('_', ' ')}</td>
                <td className="px-4 py-3 text-slate-500">{e.bankAccount?.name ?? <span className="text-amber-600">Not set</span>}</td>
                <td className="px-4 py-3 text-right font-medium">{formatMoney(e.amount.toString(), currency)}</td>
                <td className="px-4 py-3 text-right">
                  {e.expenseNumber && (
                    <DownloadExpensePdfButton
                      expenseNumber={e.expenseNumber}
                      companyName={settings?.companyName ?? 'Ignite Safety'}
                      date={formatDate(e.date)}
                      account={e.account?.name ?? e.category}
                      vendor={e.supplier?.displayName ?? e.vendor ?? ''}
                      description={e.description ?? ''}
                      method={e.method.replace('_', ' ')}
                      reference={e.reference ?? ''}
                      amount={e.amount.toString()}
                      currency={currency}
                    />
                  )}
                </td>
                {canEdit && (
                  <td className="px-4 py-3 text-right">
                    <QuickEditButton
                      title={`Edit expense of ${formatMoney(e.amount.toString(), currency)}`}
                      apiUrl={`/api/expenses/${e.id}`}
                      initialValues={{
                        accountId: e.accountId ?? '',
                        supplierId: e.supplierId ?? '',
                        vendor: e.vendor ?? '',
                        description: e.description ?? '',
                        amount: Number(e.amount),
                        method: e.method,
                        bankAccountId: e.bankAccountId ?? '',
                        date: toDateInput(e.date),
                        reference: e.reference ?? '',
                      }}
                      fields={[
                        { key: 'accountId', label: 'Chart of Accounts Category', type: 'select', options: accountOptions },
                        { key: 'supplierId', label: 'Supplier (optional)', type: 'select', options: supplierOptions },
                        { key: 'vendor', label: 'Vendor name (if no supplier record)' },
                        { key: 'description', label: 'Description' },
                        { key: 'amount', label: `Amount (${currency})`, type: 'number', step: '0.01' },
                        {
                          key: 'method',
                          label: 'Payment Method',
                          type: 'select',
                          options: METHODS.map((m) => ({ value: m, label: m.replace('_', ' ') })),
                        },
                        { key: 'bankAccountId', label: 'Paid from', type: 'select', options: bankOptions },
                        { key: 'date', label: 'Date', type: 'date' },
                        { key: 'reference', label: 'Reference #' },
                      ]}
                    />
                  </td>
                )}
              </tr>
            ))}
            {expenses.length === 0 && (
              <tr>
                <td colSpan={canEdit ? 9 : 8} className="px-4 py-10 text-center text-slate-400">
                  No expenses recorded yet.
                </td>
              </tr>
            )}
          </tbody>
        </SortTable>
      </div>
    </div>
  );
}
