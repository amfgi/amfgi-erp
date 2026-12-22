'use client';

import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';

import MoneyDirectionBadge from '@/components/accounting/MoneyDirectionBadge';
import PaymentAccountSelect from '@/components/accounting/PaymentAccountSelect';
import { DateField } from '@/components/ui/DateField';
import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { Card, CardContent } from '@/components/ui/shadcn/card';
import type { PaymentAccountOption } from '@/lib/accounting/paymentAccountOptions';
import type { PettyCashReceiptRow } from '@/lib/accounting/pettyCashDeposits';
import { formatMoney } from '@/lib/accounting/rules';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { formatDate } from '@/lib/utils/formatters';

type Status = 'WAITING' | 'DEPOSITED';
type DepositList = { rows: PettyCashReceiptRow[]; bankAccounts: PaymentAccountOption[] };

export default function DepositPage() {
  const [status, setStatus] = useState<Status>('WAITING');
  const [rows, setRows] = useState<PettyCashReceiptRow[]>([]);
  const [bankAccounts, setBankAccounts] = useState<PaymentAccountOption[]>([]);
  const [listReady, setListReady] = useState(false);
  const [selected, setSelected] = useState<PettyCashReceiptRow | null>(null);
  const [cancelTarget, setCancelTarget] = useState<PettyCashReceiptRow | null>(null);
  const [bankId, setBankId] = useState('');
  const [date, setDate] = useState(() => dubaiTodayYmd());
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (nextStatus: Status): Promise<DepositList | null> => {
    const res = await fetch(`/api/accounting/deposits?status=${nextStatus}`, { cache: 'no-store' }).catch(() => null);
    const json = await res?.json().catch(() => ({}));
    if (!res?.ok) {
      toast.error(json?.error ?? 'Could not load deposits');
      return null;
    }
    return { rows: json.data?.rows ?? [], bankAccounts: json.data?.bankAccounts ?? [] };
  }, []);

  const showList = useCallback((list: DepositList | null) => {
    setRows(list?.rows ?? []);
    if (list) setBankAccounts(list.bankAccounts);
    setListReady(true);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void load(status).then((list) => {
      if (!cancelled) showList(list);
    });
    return () => {
      cancelled = true;
    };
  }, [load, showList, status]);

  function chooseStatus(next: Status) {
    if (next === status) return;
    setListReady(false);
    setStatus(next);
  }

  function openDeposit(row: PettyCashReceiptRow) {
    setSelected(row);
    setBankId('');
    setDate(dubaiTodayYmd());
  }

  async function post(url: string, body: unknown, done: string): Promise<boolean> {
    setSaving(true);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).catch(() => null);
      const json = await res?.json().catch(() => ({}));
      if (!res?.ok) {
        toast.error(json?.error ?? 'Could not save');
        return false;
      }
      toast.success(done);
      const list = await load(status);
      if (list) showList(list);
      return true;
    } finally {
      setSaving(false);
    }
  }

  async function saveDeposit() {
    if (!selected || saving) return;
    if (!bankId) {
      toast.error('Choose the bank the money was deposited to.');
      return;
    }
    if (!date) {
      toast.error('Enter the deposit date.');
      return;
    }
    if (await post('/api/accounting/deposits', { receiptId: selected.receiptId, bankAccountId: bankId, date }, 'Deposited')) {
      setSelected(null);
    }
  }

  async function cancelDeposit() {
    if (!cancelTarget?.deposit || saving) return;
    if (await post(`/api/accounting/deposits/${cancelTarget.deposit.id}/cancel`, {}, 'Deposit cancelled')) {
      setCancelTarget(null);
    }
  }

  const deposited = status === 'DEPOSITED';
  const columns = deposited ? 7 : 5;

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Deposit</h1>
        <p className="text-sm text-muted-foreground">Invoice payments received in petty cash. Deposit one to move it into a bank account.</p>
      </div>
      <div className="flex gap-2">
        <Button type="button" size="sm" variant={deposited ? 'outline' : 'default'} onClick={() => chooseStatus('WAITING')}>To deposit</Button>
        <Button type="button" size="sm" variant={deposited ? 'default' : 'outline'} onClick={() => chooseStatus('DEPOSITED')}>Deposited</Button>
      </div>
      <Card>
        <CardContent className="overflow-auto p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="w-16 px-3 py-2 font-medium">SL</th>
                <th className="px-3 py-2 font-medium">Invoice No</th>
                <th className="px-3 py-2 font-medium">Customer name</th>
                <th className="px-3 py-2 text-right font-medium">Amount</th>
                {deposited ? (
                  <>
                    <th className="px-3 py-2 font-medium">Bank</th>
                    <th className="px-3 py-2 font-medium">Deposit date</th>
                  </>
                ) : null}
                <th className="w-32 px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {!listReady ? (
                <tr><td className="px-3 py-4 text-muted-foreground" colSpan={columns}>Loading…</td></tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td className="px-3 py-4 text-muted-foreground" colSpan={columns}>
                    {deposited ? 'Nothing deposited yet.' : 'No petty cash payments to deposit.'}
                  </td>
                </tr>
              ) : rows.map((row, index) => (
                <tr key={row.receiptId} className="border-b border-border/70 last:border-0">
                  <td className="px-3 py-2 tabular-nums">{index + 1}</td>
                  <td className="px-3 py-2">{row.invoiceNumber}</td>
                  <td className="px-3 py-2">{row.customerName}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatMoney(row.amountFils)}</td>
                  {deposited ? (
                    <>
                      <td className="px-3 py-2">{row.deposit?.bankName}</td>
                      <td className="px-3 py-2">{row.deposit ? formatDate(row.deposit.date) : ''}</td>
                    </>
                  ) : null}
                  <td className="px-3 py-2 text-right">
                    {deposited ? (
                      <Button type="button" size="sm" variant="outline" onClick={() => setCancelTarget(row)}>Cancel</Button>
                    ) : (
                      <Button type="button" size="sm" onClick={() => openDeposit(row)}>Deposit</Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Modal
        isOpen={selected != null}
        onClose={() => { if (!saving) setSelected(null); }}
        title="Deposit to bank"
        description={selected ? `${selected.customerName} · ${selected.invoiceNumber}` : undefined}
        size="sm"
        actions={(
          <>
            <Button type="button" variant="outline" disabled={saving} onClick={() => setSelected(null)}>Close</Button>
            <Button type="button" disabled={saving} onClick={() => void saveDeposit()}>{saving ? 'Saving…' : 'Save'}</Button>
          </>
        )}
      >
        {selected ? (
          <div className="space-y-3 text-sm">
            <MoneyDirectionBadge type="RECEIVABLE" />
            <dl className="grid grid-cols-2 gap-2">
              <div>
                <dt className="text-muted-foreground">From</dt>
                <dd>{selected.cashAccountName}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Amount</dt>
                <dd className="tabular-nums">{formatMoney(selected.amountFils)}</dd>
              </div>
            </dl>
            <div className="text-muted-foreground">
              Bank
              <div className="mt-1">
                <PaymentAccountSelect
                  items={bankAccounts}
                  value={bankId}
                  onChange={setBankId}
                  placeholder="Choose a bank"
                  className="h-9 w-full"
                />
              </div>
            </div>
            <label className="block text-muted-foreground">
              Deposit date
              <DateField className="mt-1 w-44" min={selected.receiptDate} max={dubaiTodayYmd()} value={date} onChange={(event) => setDate(event.target.value)} />
            </label>
          </div>
        ) : null}
      </Modal>

      <Modal
        isOpen={cancelTarget != null}
        onClose={() => { if (!saving) setCancelTarget(null); }}
        title="Cancel this deposit?"
        size="sm"
        actions={(
          <>
            <Button type="button" variant="outline" disabled={saving} onClick={() => setCancelTarget(null)}>Keep it</Button>
            <Button type="button" variant="destructive" disabled={saving} onClick={() => void cancelDeposit()}>Cancel deposit</Button>
          </>
        )}
      >
        <p className="text-sm text-foreground">
          {cancelTarget ? `${formatMoney(cancelTarget.amountFils)} goes back from ${cancelTarget.deposit?.bankName} to ${cancelTarget.cashAccountName}, dated today. You can deposit it again.` : null}
        </p>
      </Modal>
    </div>
  );
}
