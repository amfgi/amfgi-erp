'use client';

import { use, useCallback, useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { Ban, Wallet } from 'lucide-react';
import toast from 'react-hot-toast';

import HrPageChrome from '@/components/hr/HrPageChrome';
import PaySalaryModal, { type SalaryPaymentChoices } from '@/components/hr/PaySalaryModal';
import { ListTable, TuckedCells } from '@/components/ui/ListTable';
import Modal from '@/components/ui/Modal';
import { RowActionsCell, RowActionsHead } from '@/components/ui/RowActions';
import { Button } from '@/components/ui/shadcn/button';
import { formatMoney } from '@/lib/accounting/rules';
import type { SalaryMonthDetail, SalaryMonthLine, SalaryPaymentRow, salaryMonthChanges } from '@/lib/hr/payroll/salaryMonths';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/utils/formatters';
import { readApiJson } from '@/lib/utils/readApiResponse';

type Detail = SalaryMonthDetail & SalaryPaymentChoices;
type Change = Awaited<ReturnType<typeof salaryMonthChanges>>[number];
type CancelTarget = { kind: 'month' } | { kind: 'payment'; payment: SalaryPaymentRow };

export default function SalaryMonthPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const currency = useCompanyCurrency();
  const { data: session } = useSession();
  const perms = (session?.user?.permissions ?? []) as string[];
  const canView = session?.user?.isSuperAdmin || perms.includes('hr.payroll.compensation');
  const companyId = session?.user?.activeCompanyId ?? '';
  const [run, setRun] = useState<Detail | null>(null);
  const [changes, setChanges] = useState<Change[]>([]);
  const [loadError, setLoadError] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [paying, setPaying] = useState<SalaryMonthLine[] | null>(null);
  const [cancelling, setCancelling] = useState<CancelTarget | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!canView || !companyId) return;
    try {
      const res = await fetch(`/api/hr/payroll/runs/${id}`, { cache: 'no-store' });
      const json = await readApiJson<Detail>(res);
      if (res.ok && json?.success && json.data) {
        setRun(json.data);
        setLoadError('');
      } else {
        setRun(null);
        setLoadError(json?.error ?? 'Failed to load the month');
      }
    } catch {
      setLoadError('Failed to load the month');
    }
    setSelected(new Set());
  }, [canView, companyId, id]);

  useEffect(() => {
    void load();
  }, [load]);

  // Working the month out again takes a moment, so the page does not wait for it.
  useEffect(() => {
    if (!canView || !companyId) return;
    let stale = false;
    void fetch(`/api/hr/payroll/runs/${id}?changes=1`, { cache: 'no-store' })
      .then((res) => readApiJson<Change[]>(res))
      .then((json) => {
        if (!stale && json?.success) setChanges(json.data ?? []);
      })
      .catch(() => undefined);
    return () => {
      stale = true;
    };
  }, [canView, companyId, id]);

  async function confirmCancel() {
    if (!cancelling || saving) return;
    setSaving(true);
    setError('');
    try {
      const url = cancelling.kind === 'month'
        ? `/api/hr/payroll/runs/${id}`
        : `/api/hr/payroll/runs/${id}/payments/${cancelling.payment.id}`;
      const res = await fetch(url, { method: 'DELETE' });
      const json = await readApiJson(res);
      if (!res.ok || !json?.success) {
        setError(json?.error ?? 'Could not cancel');
        return;
      }
      if (cancelling.kind === 'month') {
        toast.success('Month cancelled');
        router.push('/hr/payroll/runs');
        return;
      }
      toast.success('Payment cancelled');
      setCancelling(null);
      await load();
    } catch {
      setError('Could not cancel');
    } finally {
      setSaving(false);
    }
  }

  if (!canView || !run) {
    return (
      <HrPageChrome>
        <p className="text-sm text-muted-foreground">
          {!canView ? 'You need hr.payroll.compensation permission.' : loadError || 'Loading…'}
        </p>
      </HrPageChrome>
    );
  }

  const openLines = run.lines.filter((line) => line.openFils > 0);
  const chosen = openLines.filter((line) => selected.has(line.id));
  const sum = (pick: (line: SalaryMonthLine) => number) => run.lines.reduce((total, line) => total + pick(line), 0);
  const hasPayments = run.payments.some((payment) => !payment.cancelled);

  return (
    <HrPageChrome>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Salary · {run.label}</h1>
          <p className="text-sm text-muted-foreground">
            {run.posted
              ? `Journal entry No. ${run.entryNumber}, ${formatDate(run.entryDate ?? '')}. Amounts are in ${currency}.`
              : 'This older month was never posted to the accounts.'}
          </p>
        </div>
        {run.posted ? (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={hasPayments}
              title={hasPayments ? 'Cancel the payments first' : undefined}
              onClick={() => {
                setError('');
                setCancelling({ kind: 'month' });
              }}
            >
              Cancel month
            </Button>
            <Button type="button" disabled={openLines.length === 0} onClick={() => setPaying(chosen.length > 0 ? chosen : openLines)}>
              {chosen.length > 0 ? `Pay selected (${chosen.length})` : 'Pay all'}
            </Button>
          </div>
        ) : null}
      </div>

      {changes.length > 0 ? (
        <div className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          <p>The pay of these employees changed after the month was finalized. To post the new amounts, cancel the month and finalize it again.</p>
          <ul className="mt-1 list-inside list-disc">
            {changes.map((row) => (
              <li key={row.employeeId}>{row.employeeName}: posted {formatMoney(row.postedFils)}, now {formatMoney(row.nowFils)}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <ListTable className="rounded-lg border border-border bg-popover">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
              <th data-list-aside="" className="w-px px-3 py-2">
                <input
                  type="checkbox"
                  aria-label="Select all"
                  disabled={openLines.length === 0}
                  checked={openLines.length > 0 && chosen.length === openLines.length}
                  onChange={(event) => setSelected(new Set(event.target.checked ? openLines.map((line) => line.id) : []))}
                />
              </th>
              <th className="px-3 py-2">Employee</th>
              <th className="list-tuck px-3 py-2 text-right">Salary</th>
              <th className="list-tuck px-3 py-2 text-right">Overtime</th>
              <th className="list-tuck px-3 py-2 text-right">Advance cut</th>
              <th className="px-3 py-2 text-right">To pay</th>
              <th className="px-3 py-2 text-right">Paid</th>
              <th className="px-3 py-2 text-right">Left to pay</th>
              <RowActionsHead />
            </tr>
          </thead>
          <tbody>
            {run.lines.map((line) => (
              <tr key={line.id} className="border-b border-border/60 hover:bg-muted/40">
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label={`Select ${line.employeeName}`}
                    disabled={line.openFils <= 0}
                    checked={selected.has(line.id)}
                    onChange={(event) => setSelected((current) => {
                      const next = new Set(current);
                      if (event.target.checked) next.add(line.id);
                      else next.delete(line.id);
                      return next;
                    })}
                  />
                </td>
                <td className="px-3 py-2">
                  <div className="font-medium">{line.employeeName}</div>
                  <div className="text-xs text-muted-foreground">{line.employeeCode}</div>
                  <TuckedCells
                    items={[
                      { label: 'Salary', value: formatMoney(line.salaryFils) },
                      { label: 'Overtime', value: formatMoney(line.overtimeFils) },
                      { label: 'Advance cut', value: formatMoney(line.advanceFils) },
                    ]}
                  />
                </td>
                <td className="list-tuck px-3 py-2 text-right tabular-nums">{formatMoney(line.salaryFils)}</td>
                <td className="list-tuck px-3 py-2 text-right tabular-nums">{formatMoney(line.overtimeFils)}</td>
                <td className="list-tuck px-3 py-2 text-right tabular-nums">{formatMoney(line.advanceFils)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatMoney(line.netFils)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatMoney(line.paidFils)}</td>
                <td className="px-3 py-2 text-right font-medium tabular-nums">{formatMoney(line.openFils)}</td>
                <RowActionsCell actions={[line.openFils > 0 && { label: 'Pay', icon: Wallet, onClick: () => setPaying([line]) }]} />
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <td />
              <td className="px-3 py-2">Total ({run.lines.length})</td>
              <td className="list-tuck px-3 py-2 text-right tabular-nums">{formatMoney(sum((line) => line.salaryFils))}</td>
              <td className="list-tuck px-3 py-2 text-right tabular-nums">{formatMoney(sum((line) => line.overtimeFils))}</td>
              <td className="list-tuck px-3 py-2 text-right tabular-nums">{formatMoney(sum((line) => line.advanceFils))}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatMoney(sum((line) => line.netFils))}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatMoney(sum((line) => line.paidFils))}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatMoney(sum((line) => line.openFils))}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </ListTable>

      {run.payments.length > 0 ? (
        <section className="mt-4">
          <h2 className="mb-2 text-sm font-semibold">Payments</h2>
          <ListTable className="rounded-lg border border-border bg-popover">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Paid from</th>
                  <th className="px-3 py-2">Employees</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  <RowActionsHead />
                </tr>
              </thead>
              <tbody>
                {run.payments.map((payment) => (
                  <tr key={payment.id} className={cn('border-b border-border/60', payment.cancelled && 'text-muted-foreground')}>
                    <td className="whitespace-nowrap px-3 py-2">{formatDate(payment.date)}</td>
                    <td className="px-3 py-2">{payment.account}</td>
                    <td className="max-w-80 truncate px-3 py-2" title={payment.employees.join(', ')}>{payment.employees.join(', ')}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatMoney(payment.amountFils)}
                      {payment.cancelled ? <div className="text-xs">Cancelled</div> : null}
                    </td>
                    <RowActionsCell
                      actions={[!payment.cancelled && {
                        label: 'Cancel payment',
                        icon: Ban,
                        tone: 'danger',
                        onClick: () => {
                          setError('');
                          setCancelling({ kind: 'payment', payment });
                        },
                      }]}
                    />
                  </tr>
                ))}
              </tbody>
            </table>
          </ListTable>
        </section>
      ) : null}

      {paying ? (
        <PaySalaryModal
          run={run}
          lines={paying}
          choices={run}
          onClose={() => {
            setPaying(null);
            void load();
          }}
          onSaved={() => {
            setPaying(null);
            toast.success('Payment saved');
            void load();
          }}
        />
      ) : null}

      <Modal
        isOpen={cancelling !== null}
        onClose={() => {
          if (!saving) setCancelling(null);
        }}
        title={cancelling?.kind === 'payment' ? 'Cancel payment' : 'Cancel month'}
        size="sm"
        actions={(
          <>
            <Button type="button" variant="outline" disabled={saving} onClick={() => setCancelling(null)}>Back</Button>
            <Button type="button" variant="destructive" disabled={saving} onClick={() => void confirmCancel()}>
              {saving ? 'Cancelling…' : cancelling?.kind === 'payment' ? 'Cancel payment' : 'Cancel month'}
            </Button>
          </>
        )}
      >
        <p className="text-sm text-muted-foreground">
          {cancelling?.kind === 'payment'
            ? `The payment of ${formatMoney(cancelling.payment.amountFils)} is reversed on the same date, and the salary is open again.`
            : `The salary entry of ${run.label} is reversed on the same date, and the advances cut in it are open again. You can then finalize the month again.`}
        </p>
        {error ? <p className="mt-2 text-sm text-destructive">{error}</p> : null}
      </Modal>
    </HrPageChrome>
  );
}
