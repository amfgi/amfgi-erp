'use client';

import { useCallback, useEffect, useState } from 'react';
import { Ban, Pencil, Trash2 } from 'lucide-react';

import PaymentAccountSelect from '@/components/accounting/PaymentAccountSelect';
import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';

import { DateField } from '@/components/ui/DateField';
import { openOnDoubleClick, RowActionsCell, RowActionsHead } from '@/components/ui/RowActions';
import { ListTable, TuckedCells } from '@/components/ui/ListTable';
import { selectionFromPaymentAccountMemory, type PaymentAccountMemory } from '@/lib/accounting/paymentAccountMemory';
import type { PaymentAccountOption } from '@/lib/accounting/paymentAccountOptions';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import type { AdvanceMethod } from '@/lib/hr/payroll/salaryPosting';
import { cn } from '@/lib/utils';
type AdvanceRow = {
  id: string;
  date: string;
  amount: number;
  note: string | null;
  state: 'NOT_POSTED' | 'OPEN' | 'RECOVERED' | 'CANCELLED';
  method: AdvanceMethod | null;
  paidFrom: string | null;
  monthlyRecovery: number | null;
  recovered: number;
  balance: number;
};
type PaymentChoices = { cashAccounts: PaymentAccountOption[]; bankAccounts: PaymentAccountOption[]; paymentAccountMemory?: PaymentAccountMemory };

const ADVANCE_STATE: Record<AdvanceRow['state'], { label: string; hint: string }> = {
  OPEN: { label: 'Open', hint: 'Part or all of it is still to be cut from salary.' },
  RECOVERED: { label: 'Paid back', hint: 'All of it was cut from salary.' },
  CANCELLED: { label: 'Cancelled', hint: 'Its entry was reversed.' },
  NOT_POSTED: { label: 'Not in accounts', hint: 'Recorded before advances were posted to the accounts. Edit it to post it.' },
};
type WarningRow = { id: string; date: string; note: string };

type Draft = {
  id: string | null;
  /** The same for every try to save this form, so a repeated save adds one advance. */
  formId: string;
  date: string;
  amount: string;
  note: string;
  method: AdvanceMethod | '';
  cashAccountId: string;
  bankAccountId: string;
  monthlyRecovery: string;
  /** In the accounts already, so only the note and the monthly cut can change. */
  posted: boolean;
};

function monthlyCutLabel(row: AdvanceRow): string {
  if (row.monthlyRecovery == null) return 'As much as possible';
  return row.monthlyRecovery === 0 ? 'Not cut now' : row.monthlyRecovery.toFixed(2);
}

const emptyDraft: Draft = { id: null, formId: '', date: '', amount: '', note: '', method: '', cashAccountId: '', bankAccountId: '', monthlyRecovery: '', posted: false };

const fieldClass =
  'mt-1 w-full rounded-lg border border-white/10 bg-slate-950/80 px-3 py-2 text-sm text-white focus:border-emerald-500/40 focus:outline-none focus:ring-1 focus:ring-emerald-500/30';

export function EmployeeRecords({
  employeeId,
  canEditWarnings,
  canPayroll,
}: {
  employeeId: string;
  canEditWarnings: boolean;
  canPayroll: boolean;
}) {
  const [warnings, setWarnings] = useState<WarningRow[]>([]);
  const [advances, setAdvances] = useState<AdvanceRow[]>([]);
  const [choices, setChoices] = useState<PaymentChoices>({ cashAccounts: [], bankAccounts: [] });
  const [error, setError] = useState('');
  const [warningDraft, setWarningDraft] = useState<Draft | null>(null);
  const [advanceDraft, setAdvanceDraft] = useState<Draft | null>(null);
  const [removeTarget, setRemoveTarget] = useState<{ kind: 'warning' | 'advance'; row: WarningRow | AdvanceRow } | null>(null);
  const [saving, setSaving] = useState(false);

  const loadWarnings = useCallback(async () => {
    const res = await fetch(`/api/hr/employees/${employeeId}/warnings`, { cache: 'no-store' });
    const json = await res.json();
    if (!res.ok || !json.success) throw new Error(json.error || 'Could not load warnings');
    setWarnings(json.data.warnings ?? []);
  }, [employeeId]);

  const loadAdvances = useCallback(async () => {
    const res = await fetch(`/api/hr/employees/${employeeId}/advances`, { cache: 'no-store' });
    const json = await res.json();
    if (!res.ok || !json.success) throw new Error(json.error || 'Could not load advances');
    setAdvances(json.data.advances ?? []);
    setChoices({
      cashAccounts: json.data.cashAccounts ?? [],
      bankAccounts: json.data.bankAccounts ?? [],
      paymentAccountMemory: json.data.paymentAccountMemory,
    });
  }, [employeeId]);

  useEffect(() => {
    let cancelled = false;
    setError('');
    Promise.all([loadWarnings(), canPayroll ? loadAdvances() : Promise.resolve()])
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load records');
      });
    return () => {
      cancelled = true;
    };
  }, [canPayroll, loadAdvances, loadWarnings]);

  async function saveWarning() {
    if (!warningDraft) return;
    setSaving(true);
    setError('');
    try {
      const url = warningDraft.id
        ? `/api/hr/employees/${employeeId}/warnings/${warningDraft.id}`
        : `/api/hr/employees/${employeeId}/warnings`;
      const res = await fetch(url, {
        method: warningDraft.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: warningDraft.date, note: warningDraft.note }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Could not save the warning');
      setWarningDraft(null);
      await loadWarnings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the warning');
    } finally {
      setSaving(false);
    }
  }

  async function saveAdvance() {
    if (!advanceDraft) return;
    setSaving(true);
    setError('');
    try {
      const url = advanceDraft.id
        ? `/api/hr/employees/${employeeId}/advances/${advanceDraft.id}`
        : `/api/hr/employees/${employeeId}/advances`;
      const res = await fetch(url, {
        method: advanceDraft.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          formId: advanceDraft.formId,
          date: advanceDraft.date,
          amount: advanceDraft.amount,
          note: advanceDraft.note,
          method: advanceDraft.method || null,
          paidFromAccountId: advanceDraft.method === 'DEPOSIT' ? advanceDraft.bankAccountId : advanceDraft.cashAccountId,
          monthlyRecovery: advanceDraft.monthlyRecovery,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Could not save the advance');
      setAdvanceDraft(null);
      await loadAdvances();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the advance');
    } finally {
      setSaving(false);
    }
  }

  function editWarning(row: WarningRow) {
    setWarningDraft({ ...emptyDraft, id: row.id, date: row.date, note: row.note });
  }

  function editAdvance(row: AdvanceRow) {
    if (row.state === 'CANCELLED') return;
    setError('');
    setAdvanceDraft({
      ...emptyDraft,
      ...accountSelection(),
      method: row.method ?? '',
      id: row.id,
      date: row.date,
      amount: row.amount.toFixed(2),
      note: row.note ?? '',
      monthlyRecovery: row.monthlyRecovery?.toFixed(2) ?? '',
      posted: row.state !== 'NOT_POSTED',
    });
  }

  /** The petty cash and bank this user picked last. Salaries and advances are not paid by cheque here. */
  function accountSelection(): Pick<Draft, 'method' | 'cashAccountId' | 'bankAccountId'> {
    const selection = selectionFromPaymentAccountMemory(
      choices.paymentAccountMemory,
      choices.cashAccounts.map((row) => row.id),
      choices.bankAccounts.map((row) => row.id),
    );
    return { ...selection, method: selection.method === 'DEPOSIT' ? 'DEPOSIT' : 'CASH' };
  }

  function closeDialogs() {
    setError('');
    setAdvanceDraft(null);
    setRemoveTarget(null);
  }

  function addAdvance() {
    setError('');
    setAdvanceDraft({ ...emptyDraft, ...accountSelection(), formId: crypto.randomUUID(), date: dubaiTodayYmd() });
  }

  async function confirmRemove() {
    if (!removeTarget) return;
    setSaving(true);
    setError('');
    try {
      const url =
        removeTarget.kind === 'warning'
          ? `/api/hr/employees/${employeeId}/warnings/${removeTarget.row.id}`
          : `/api/hr/employees/${employeeId}/advances/${removeTarget.row.id}`;
      const res = await fetch(url, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Could not delete the record');
      setRemoveTarget(null);
      if (removeTarget.kind === 'warning') await loadWarnings();
      else await loadAdvances();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the record');
    } finally {
      setSaving(false);
    }
  }

  const cancelling = removeTarget?.kind === 'advance' && (removeTarget.row as AdvanceRow).state !== 'NOT_POSTED';

  return (
    <div className="space-y-6">
      {error ? <p className="text-sm text-red-300">{error}</p> : null}

      <section className="rounded-2xl border border-white/10 bg-slate-900/35 p-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-white">Warnings</h2>
            <p className="text-sm text-slate-400">Disciplinary notes kept on this employee. These are separate from HR notes.</p>
          </div>
          {canEditWarnings ? (
            <Button type="button" onClick={() => setWarningDraft(emptyDraft)}>
              Add warning
            </Button>
          ) : null}
        </div>
        <ListTable className="mt-4 rounded-lg bg-popover">
          <table className="min-w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Note</th>
                {canEditWarnings ? <RowActionsHead /> : null}
              </tr>
            </thead>
            <tbody>
              {warnings.length === 0 ? (
                <tr>
                  <td colSpan={canEditWarnings ? 3 : 2} className="px-3 py-6 text-slate-500">
                    No warnings recorded.
                  </td>
                </tr>
              ) : (
                warnings.map((row) => (
                  <tr
                    key={row.id}
                    className={cn('border-t border-white/5', canEditWarnings && 'cursor-pointer hover:bg-white/5')}
                    {...(canEditWarnings ? openOnDoubleClick(() => editWarning(row)) : undefined)}
                  >
                    <td className="px-3 py-3 text-slate-200">{row.date}</td>
                    <td className="px-3 py-3 text-slate-300">{row.note}</td>
                    {canEditWarnings ? (
                      <RowActionsCell
                        actions={[
                          { label: 'Edit', icon: Pencil, onClick: () => editWarning(row) },
                          { label: 'Delete', icon: Trash2, tone: 'danger', onClick: () => setRemoveTarget({ kind: 'warning', row }) },
                        ]}
                      />
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </ListTable>
      </section>

      {canPayroll ? (
        <section className="rounded-2xl border border-white/10 bg-slate-900/35 p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-white">Advances</h2>
              <p className="text-sm text-slate-400">Money given before salary. It is posted to the accounts, and cut from the salary when a month is finalized.</p>
            </div>
            <Button type="button" onClick={addAdvance}>
              Add advance
            </Button>
          </div>
          <ListTable className="mt-4 rounded-lg bg-popover">
            <table className="min-w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  <th className="list-tuck px-3 py-2 text-right">Cut so far</th>
                  <th className="px-3 py-2 text-right">Balance</th>
                  <th className="list-tuck px-3 py-2">Paid from</th>
                  <th className="list-tuck px-3 py-2">Monthly cut</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="list-tuck px-3 py-2">Note</th>
                  <RowActionsHead />
                </tr>
              </thead>
              <tbody>
                {advances.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-3 py-6 text-slate-500">
                      No advances recorded.
                    </td>
                  </tr>
                ) : (
                  advances.map((row) => (
                    <tr
                      key={row.id}
                      className={cn('border-t border-white/5', row.state !== 'CANCELLED' && 'cursor-pointer hover:bg-white/5')}
                      {...(row.state === 'CANCELLED' ? undefined : openOnDoubleClick(() => editAdvance(row)))}
                    >
                      <td className="px-3 py-3 text-slate-200">
                        {row.date}
                        <TuckedCells
                          items={[
                            { label: 'Cut so far', value: row.recovered.toFixed(2) },
                            { label: 'Paid from', value: row.paidFrom || '—' },
                            { label: 'Monthly cut', value: monthlyCutLabel(row) },
                            ...(row.note ? [{ label: 'Note', value: row.note }] : []),
                          ]}
                        />
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-200">{row.amount.toFixed(2)}</td>
                      <td className="list-tuck px-3 py-3 text-right tabular-nums text-slate-300">{row.recovered.toFixed(2)}</td>
                      <td className="px-3 py-3 text-right font-medium tabular-nums text-slate-200">{row.balance.toFixed(2)}</td>
                      <td className="list-tuck px-3 py-3 text-slate-300">{row.paidFrom || '—'}</td>
                      <td className="list-tuck px-3 py-3 text-slate-300">{monthlyCutLabel(row)}</td>
                      <td className="px-3 py-3 text-slate-300"><span title={ADVANCE_STATE[row.state].hint}>{ADVANCE_STATE[row.state].label}</span></td>
                      <td className="list-tuck px-3 py-3 text-slate-300">{row.note || '—'}</td>
                      <RowActionsCell
                        actions={[
                          row.state !== 'CANCELLED' && { label: 'Edit', icon: Pencil, onClick: () => editAdvance(row) },
                          row.state === 'NOT_POSTED' && { label: 'Delete', icon: Trash2, tone: 'danger', onClick: () => setRemoveTarget({ kind: 'advance', row }) },
                          (row.state === 'OPEN' || row.state === 'RECOVERED') && { label: 'Cancel advance', icon: Ban, tone: 'danger', onClick: () => setRemoveTarget({ kind: 'advance', row }) },
                        ]}
                      />
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </ListTable>
        </section>
      ) : null}

      <Modal
        isOpen={warningDraft !== null}
        onClose={() => setWarningDraft(null)}
        title={warningDraft?.id ? 'Edit warning' : 'Add warning'}
        actions={
          <>
            <Button type="button" variant="secondary" onClick={() => setWarningDraft(null)} disabled={saving}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void saveWarning()} disabled={saving}>
              {saving ? 'Saving...' : 'Save'}
            </Button>
          </>
        }
      >
        <label className="block text-xs font-medium uppercase tracking-wider text-slate-500">
          Date
          <DateField className={fieldClass} value={warningDraft?.date ?? ''} onChange={(event) => setWarningDraft((current) => current && { ...current, date: event.target.value })} />
        </label>
        <label className="mt-3 block text-xs font-medium uppercase tracking-wider text-slate-500">
          Note
          <textarea className={fieldClass} rows={4} value={warningDraft?.note ?? ''} onChange={(event) => setWarningDraft((current) => current && { ...current, note: event.target.value })} />
        </label>
      </Modal>

      <Modal
        isOpen={advanceDraft !== null}
        onClose={closeDialogs}
        title={advanceDraft?.id ? 'Edit advance' : 'Add advance'}
        actions={
          <>
            <Button type="button" variant="secondary" onClick={closeDialogs} disabled={saving}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void saveAdvance()} disabled={saving}>
              {saving ? 'Saving...' : 'Save'}
            </Button>
          </>
        }
      >
        <label className="block text-xs font-medium uppercase tracking-wider text-slate-500">
          Date
          <DateField className={fieldClass} max={dubaiTodayYmd()} disabled={advanceDraft?.posted} value={advanceDraft?.date ?? ''} onChange={(event) => setAdvanceDraft((current) => current && { ...current, date: event.target.value })} />
        </label>
        <label className="mt-3 block text-xs font-medium uppercase tracking-wider text-slate-500">
          Amount
          <input className={fieldClass} inputMode="decimal" disabled={advanceDraft?.posted} value={advanceDraft?.amount ?? ''} onChange={(event) => setAdvanceDraft((current) => current && { ...current, amount: event.target.value })} />
        </label>
        {advanceDraft?.posted ? (
          <p className="mt-2 text-xs text-slate-400">This advance is in the accounts. To change the date, amount or account, cancel it and add it again.</p>
        ) : (
          <>
            <label className="mt-3 block text-xs font-medium uppercase tracking-wider text-slate-500">
              Payment
              <select
                className={fieldClass}
                value={advanceDraft?.method ?? ''}
                onChange={(event) => setAdvanceDraft((current) => current && { ...current, method: event.target.value as Draft['method'] })}
              >
                {advanceDraft?.id ? <option value="">Keep as a note, not in accounts</option> : null}
                <option value="CASH">Cash</option>
                <option value="DEPOSIT">Bank transfer</option>
                <option value="OPENING">Opening balance (given before, no money moves now)</option>
              </select>
            </label>
            {advanceDraft?.method === 'CASH' ? (
              <label className="mt-3 block text-xs font-medium uppercase tracking-wider text-slate-500">
                Petty cash
                <PaymentAccountSelect
                  items={choices.cashAccounts}
                  value={advanceDraft.cashAccountId}
                  onChange={(id) => setAdvanceDraft((current) => current && { ...current, cashAccountId: id })}
                  placeholder="Petty cash"
                  className={fieldClass}
                />
              </label>
            ) : null}
            {advanceDraft?.method === 'DEPOSIT' ? (
              <label className="mt-3 block text-xs font-medium uppercase tracking-wider text-slate-500">
                Bank
                <PaymentAccountSelect
                  items={choices.bankAccounts}
                  value={advanceDraft.bankAccountId}
                  onChange={(id) => setAdvanceDraft((current) => current && { ...current, bankAccountId: id })}
                  placeholder="Bank"
                  className={fieldClass}
                />
              </label>
            ) : null}
          </>
        )}
        {advanceDraft?.method || advanceDraft?.posted ? (
          <label className="mt-3 block text-xs font-medium uppercase tracking-wider text-slate-500">
            Cut each month
            <input
              className={fieldClass}
              inputMode="decimal"
              placeholder="As much as the salary allows"
              value={advanceDraft.monthlyRecovery}
              onChange={(event) => setAdvanceDraft((current) => current && { ...current, monthlyRecovery: event.target.value })}
            />
            <span className="mt-1 block normal-case tracking-normal text-slate-400">The most to cut from one month. 0 stops the cutting for now.</span>
          </label>
        ) : null}
        <label className="mt-3 block text-xs font-medium uppercase tracking-wider text-slate-500">
          Note
          <textarea className={fieldClass} rows={3} value={advanceDraft?.note ?? ''} onChange={(event) => setAdvanceDraft((current) => current && { ...current, note: event.target.value })} />
        </label>
        {error ? <p className="mt-2 text-sm text-red-300">{error}</p> : null}
      </Modal>

      <Modal
        isOpen={removeTarget !== null}
        onClose={closeDialogs}
        title={cancelling ? 'Cancel advance' : removeTarget?.kind === 'advance' ? 'Delete advance' : 'Delete warning'}
        description={cancelling ? 'Its entry is reversed on the same date, and the advance stays in the list as cancelled.' : 'This removes the record from the employee history.'}
        actions={
          <>
            <Button type="button" variant="secondary" onClick={closeDialogs} disabled={saving}>
              {cancelling ? 'Back' : 'Cancel'}
            </Button>
            <Button type="button" variant="destructive" onClick={() => void confirmRemove()} disabled={saving}>
              {cancelling ? (saving ? 'Cancelling...' : 'Cancel advance') : saving ? 'Deleting...' : 'Delete'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-300">{cancelling ? 'Cancel' : 'Delete'} this {removeTarget?.kind === 'advance' ? 'advance' : 'warning'}?</p>
        {error ? <p className="mt-2 text-sm text-red-300">{error}</p> : null}
      </Modal>
    </div>
  );
}
