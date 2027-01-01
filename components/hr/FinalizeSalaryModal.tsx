'use client';

import { useEffect, useState } from 'react';

import { Info } from 'lucide-react';

import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { formatMoney } from '@/lib/accounting/rules';
import type { SalaryPreview } from '@/lib/hr/payroll/salaryMonths';
import { salaryMonthLabel } from '@/lib/hr/payroll/salaryPosting';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { formatDate } from '@/lib/utils/formatters';
import { readApiJson } from '@/lib/utils/readApiResponse';

const NOTICE = 'rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-foreground';

const NAMES_SHOWN = 8;

function employeeNames(rows: Array<{ employeeCode: string; employeeName: string }>): string {
  const names = rows.slice(0, NAMES_SHOWN).map((row) => `${row.employeeCode} ${row.employeeName}`).join(', ');
  return rows.length > NAMES_SHOWN ? `${names} and ${rows.length - NAMES_SHOWN} more` : names;
}

export default function FinalizeSalaryModal({
  months,
  onClose,
  onDone,
}: {
  /** The months that can be finalized now, newest first. */
  months: string[];
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const currency = useCompanyCurrency();
  const [month, setMonth] = useState(months[0] ?? '');
  const [preview, setPreview] = useState<SalaryPreview | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [acceptManual, setAcceptManual] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!month) return;
    let stale = false;
    void fetch(`/api/hr/payroll/runs?preview=${month}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await readApiJson<SalaryPreview>(res);
        if (stale) return;
        if (res.ok && json?.success && json.data) {
          setPreview(json.data);
          return;
        }
        setLoadFailed(true);
        setError(json?.error ?? 'Could not work out the salaries');
      })
      .catch(() => {
        if (stale) return;
        setLoadFailed(true);
        setError('Could not work out the salaries');
      });
    return () => {
      stale = true;
    };
  }, [month, reload]);

  /** The amounts on screen are old, so they go until the new ones are here. */
  function clearPreview() {
    setPreview(null);
    setLoadFailed(false);
    setAcceptManual(false);
  }

  const needsManualTick = Boolean(preview?.manualEntries.length);

  async function finalize() {
    if (!preview || saving) return;
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/hr/payroll/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          month: preview.month,
          grossFils: preview.totals.grossFils,
          netFils: preview.totals.netFils,
          acceptManualEntries: acceptManual,
        }),
      });
      const json = await readApiJson<{ id: string }>(res);
      if (res.ok && json?.success && json.data) {
        onDone(json.data.id);
        return;
      }
      setError(json?.error ?? 'Could not finalize the month');
      if (res.status === 409) {
        clearPreview();
        setReload((count) => count + 1);
      }
    } catch {
      setError('Could not finalize the month');
    }
    setSaving(false);
  }

  return (
    <Modal
      isOpen
      onClose={() => {
        if (!saving) onClose();
      }}
      title="Finalize month"
      description="Posts each employee’s salary and overtime as owed to them, and cuts their advances."
      size="xl"
      actions={(
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button
            type="button"
            disabled={saving || !preview || preview.rows.length === 0 || (needsManualTick && !acceptManual)}
            onClick={() => void finalize()}
          >
            {saving ? 'Posting…' : 'Finalize and post'}
          </Button>
        </>
      )}
    >
      {months.length === 0 ? (
        <p className="text-sm text-muted-foreground">There is no month to finalize. A month is listed after it ends, when it has attendance and is not finalized yet.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5 text-sm text-muted-foreground sm:w-56">
            Month
            <select
              className="flex h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground"
              value={month}
              disabled={saving}
              onChange={(event) => {
                setError('');
                clearPreview();
                setMonth(event.target.value);
              }}
            >
              {months.map((value) => <option key={value} value={value}>{salaryMonthLabel(value)}</option>)}
            </select>
          </label>
          <div className="flex gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div>
              <p className="font-medium text-foreground">Check before you post, above all for an older month</p>
              <ul className="mt-1 list-inside list-disc">
                <li>Attendance, salary rates, fines and advances of the month are complete and correct.</li>
                <li>The salary of this month is not in the accounts already, such as from a journal entry. It would count twice.</li>
                <li>If it was already paid, use Pay after this and choose the real payment date. Until then it shows as still owed.</li>
              </ul>
              <p className="mt-1">Only months that are over and have attendance are listed. A mistake can be undone with Cancel month.</p>
            </div>
          </div>

          {!preview && !loadFailed ? <p className="py-6 text-center text-sm text-muted-foreground">Working out the salaries…</p> : null}

          {preview ? (
            <>
              {preview.withoutSalary.length > 0 ? (
                <p className={NOTICE}>
                  No salary is set for {employeeNames(preview.withoutSalary)}. Nothing is posted for them.
                </p>
              ) : null}
              {preview.withoutAttendance.length > 0 ? (
                <p className={NOTICE}>
                  No attendance in {preview.label} for {employeeNames(preview.withoutAttendance)}. Nothing is posted for them.
                </p>
              ) : null}
              {preview.nothingToPay.length > 0 ? (
                <p className={NOTICE}>
                  After fines and other cuts there is nothing to pay in {preview.label} for {employeeNames(preview.nothingToPay)}. Nothing is posted for them.
                </p>
              ) : null}
              {preview.carriedFines.length > 0 ? (
                <div className={NOTICE}>
                  <p>These fines are more than the pay of {preview.label}. The rest moves to {salaryMonthLabel(preview.fineCarryMonth)}:</p>
                  <ul className="mt-1 list-inside list-disc">
                    {preview.carriedFines.map((row) => (
                      <li key={row.employeeId}>{row.employeeCode} {row.employeeName}, {formatMoney(row.fils)}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {needsManualTick ? (
                <div className={NOTICE}>
                  <p>Salary entries typed on the Journal page in this month:</p>
                  <ul className="my-1 list-inside list-disc">
                    {preview.manualEntries.map((row) => (
                      <li key={row.id}>No. {row.entryNumber}, {formatDate(row.date)}, {formatMoney(row.amountFils)}</li>
                    ))}
                  </ul>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={acceptManual}
                      disabled={saving}
                      onChange={(event) => setAcceptManual(event.target.checked)}
                    />
                    <span>They are for something else, so the salary is not counted twice.</span>
                  </label>
                </div>
              ) : null}

              {preview.rows.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">There is no salary to post for {preview.label}.</p>
              ) : (
                <>
                  <div className="max-h-80 overflow-auto rounded-md border border-border">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-popover">
                        <tr className="border-b border-border text-left text-xs text-muted-foreground">
                          <th className="px-3 py-1.5 font-medium">Employee</th>
                          <th className="px-3 py-1.5 text-right font-medium">Salary</th>
                          <th className="px-3 py-1.5 text-right font-medium">Overtime</th>
                          <th className="px-3 py-1.5 text-right font-medium">Advance cut</th>
                          <th className="px-3 py-1.5 text-right font-medium">To pay</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.rows.map((row) => (
                          <tr key={row.employeeId} className="border-b border-border/70 last:border-0">
                            <td className="px-3 py-1.5">
                              <div className="font-medium">{row.employeeName}</div>
                              <div className="text-xs text-muted-foreground">{row.employeeCode} · {row.group === 'OFFICE' ? 'Office staff' : 'Labour'}</div>
                            </td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(row.salaryFils)}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(row.overtimeFils)}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(row.advanceFils)}</td>
                            <td className="px-3 py-1.5 text-right font-medium tabular-nums">{formatMoney(row.netFils)}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="sticky bottom-0 bg-popover">
                        <tr className="border-t border-border font-semibold">
                          <td className="px-3 py-1.5">Total ({preview.rows.length})</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(preview.totals.salaryFils)}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(preview.totals.overtimeFils)}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(preview.totals.advanceFils)}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(preview.totals.netFils)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    The entry is dated {formatDate(preview.entryDate)}. Amounts are in {currency}. Fines are already taken out of the salary.
                  </p>
                </>
              )}
            </>
          ) : null}
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>
      )}
    </Modal>
  );
}
