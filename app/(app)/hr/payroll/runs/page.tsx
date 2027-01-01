'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { Eye } from 'lucide-react';
import toast from 'react-hot-toast';

import FinalizeSalaryModal from '@/components/hr/FinalizeSalaryModal';
import HrPageChrome from '@/components/hr/HrPageChrome';
import { ListTable, TuckedCells } from '@/components/ui/ListTable';
import { openOnDoubleClick, RowActionsCell, RowActionsHead } from '@/components/ui/RowActions';
import { Button } from '@/components/ui/shadcn/button';
import { formatMoney } from '@/lib/accounting/rules';
import type { SalaryMonthRow } from '@/lib/hr/payroll/salaryMonths';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { readApiJson } from '@/lib/utils/readApiResponse';

export default function SalaryMonthsPage() {
  const router = useRouter();
  const currency = useCompanyCurrency();
  const { data: session } = useSession();
  const perms = (session?.user?.permissions ?? []) as string[];
  const canView = session?.user?.isSuperAdmin || perms.includes('hr.payroll.compensation');
  const companyId = session?.user?.activeCompanyId ?? '';
  const [rows, setRows] = useState<SalaryMonthRow[]>([]);
  const [openMonths, setOpenMonths] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [finalizeOpen, setFinalizeOpen] = useState(false);

  const load = useCallback(async () => {
    if (!canView || !companyId) return;
    setLoading(true);
    try {
      const res = await fetch('/api/hr/payroll/runs', { cache: 'no-store' });
      const json = await readApiJson<{ months: SalaryMonthRow[]; openMonths: string[] }>(res);
      if (!res.ok || !json?.success) toast.error(json?.error ?? 'Failed to load salaries');
      const data = res.ok && json?.success ? json.data : undefined;
      setRows(data?.months ?? []);
      setOpenMonths(data?.openMonths ?? []);
    } catch {
      toast.error('Failed to load salaries');
    } finally {
      setLoading(false);
    }
  }, [canView, companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!canView) {
    return (
      <HrPageChrome>
        <p className="text-sm text-muted-foreground">You need hr.payroll.compensation permission.</p>
      </HrPageChrome>
    );
  }

  return (
    <HrPageChrome>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Salary</h1>
          <p className="text-sm text-muted-foreground">
            Finalize a month to post its salaries to the accounts, then open it to pay them. Amounts are in {currency}.
          </p>
        </div>
        <Button
          type="button"
          disabled={loading}
          onClick={() => {
            if (!companyId) toast.error('Choose a company in the sidebar first');
            else setFinalizeOpen(true);
          }}
        >
          Finalize month
        </Button>
      </div>

      <ListTable className="rounded-lg border border-border bg-popover">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
              <th className="px-3 py-2">Month</th>
              <th className="list-tuck px-3 py-2 text-right">Employees</th>
              <th className="px-3 py-2 text-right">Salary</th>
              <th className="list-tuck px-3 py-2 text-right">Advance cut</th>
              <th className="px-3 py-2 text-right">Paid</th>
              <th className="px-3 py-2 text-right">Left to pay</th>
              <RowActionsHead />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-sm text-muted-foreground">
                  {loading ? 'Loading…' : 'No month is finalized yet.'}
                </td>
              </tr>
            ) : rows.map((row) => (
              <tr
                key={row.id}
                className="cursor-pointer border-b border-border/60 hover:bg-muted/40"
                {...openOnDoubleClick(() => router.push(`/hr/payroll/runs/${row.id}`))}
              >
                <td className="px-3 py-2">
                  <div className="font-medium">{row.label}</div>
                  {row.posted ? null : <div className="text-xs text-muted-foreground">Not in accounts</div>}
                  <TuckedCells
                    items={[
                      { label: 'Employees', value: row.employees },
                      { label: 'Advance cut', value: formatMoney(row.advanceFils) },
                    ]}
                  />
                </td>
                <td className="list-tuck px-3 py-2 text-right tabular-nums">{row.employees}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatMoney(row.grossFils)}</td>
                <td className="list-tuck px-3 py-2 text-right tabular-nums">{formatMoney(row.advanceFils)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatMoney(row.paidFils)}</td>
                <td className="px-3 py-2 text-right font-medium tabular-nums">{row.posted ? formatMoney(row.openFils) : '—'}</td>
                <RowActionsCell actions={[{ label: 'Open', icon: Eye, href: `/hr/payroll/runs/${row.id}` }]} />
              </tr>
            ))}
          </tbody>
        </table>
      </ListTable>

      {finalizeOpen ? (
        <FinalizeSalaryModal
          months={openMonths}
          onClose={() => setFinalizeOpen(false)}
          onDone={(id) => router.push(`/hr/payroll/runs/${id}`)}
        />
      ) : null}
    </HrPageChrome>
  );
}
