'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronRight, Landmark, Undo2 } from 'lucide-react';
import toast from 'react-hot-toast';

import BalanceAmount from '@/components/accounting/BalanceAmount';
import MoneyDirectionBadge from '@/components/accounting/MoneyDirectionBadge';
import PaymentAccountSelect from '@/components/accounting/PaymentAccountSelect';
import { DateField } from '@/components/ui/DateField';
import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { Card, CardContent } from '@/components/ui/shadcn/card';
import { Input } from '@/components/ui/shadcn/input';
import { RowActionsCell, RowActionsHead } from '@/components/ui/RowActions';
import { ListTable } from '@/components/ui/ListTable';
import type { PaymentAccountOption } from '@/lib/accounting/paymentAccountOptions';
import {
  autoAdjustmentFils,
  depositTotalProblem,
  parseAdjustment,
  roundDownAdjustmentFils,
} from '@/lib/accounting/pettyCashDepositRules';
import type { PettyCashDepositRow, PettyCashReceiptRow } from '@/lib/accounting/pettyCashDeposits';
import { filsToDecimalString, formatMoney } from '@/lib/accounting/rules';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { formatDate } from '@/lib/utils/formatters';
import { cn } from '@/lib/utils';

type Status = 'WAITING' | 'DEPOSITED';
type CashBalance = { id: string; name: string; balanceFils: number };
type DepositList = {
  receipts: PettyCashReceiptRow[];
  deposits: PettyCashDepositRow[];
  bankAccounts: PaymentAccountOption[];
  cashBalances: CashBalance[];
};

function customerNames(names: string[]): string {
  const unique = [...new Set(names)];
  return unique.length > 2 ? `${unique.slice(0, 2).join(', ')} +${unique.length - 2} more` : unique.join(', ');
}

const NUMBERS_SHOWN = 4;

/** The invoice numbers of a deposit. A long list is cut, because opening the row lists every one. */
function InvoiceNumbers({ numbers }: { numbers: string[] }) {
  const unique = [...new Set(numbers)];
  const shown = unique.slice(0, NUMBERS_SHOWN);
  return (
    <span>
      {shown.map((number, index) => (
        <Fragment key={number}>
          <span className="whitespace-nowrap">{number}{index < shown.length - 1 ? ',' : ''}</span>{' '}
        </Fragment>
      ))}
      {unique.length > shown.length ? <span className="whitespace-nowrap text-muted-foreground">+{unique.length - shown.length} more</span> : null}
    </span>
  );
}

function signedMoney(fils: number): string {
  return fils > 0 ? `+${formatMoney(fils)}` : formatMoney(fils);
}

export default function DepositPage() {
  const [status, setStatus] = useState<Status>('WAITING');
  const [receipts, setReceipts] = useState<PettyCashReceiptRow[]>([]);
  const [deposits, setDeposits] = useState<PettyCashDepositRow[]>([]);
  const [bankAccounts, setBankAccounts] = useState<PaymentAccountOption[]>([]);
  const [cashBalances, setCashBalances] = useState<CashBalance[]>([]);
  const [listReady, setListReady] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [depositRows, setDepositRows] = useState<PettyCashReceiptRow[]>([]);
  const [openDepositId, setOpenDepositId] = useState('');
  const [cancelTarget, setCancelTarget] = useState<PettyCashDepositRow | null>(null);
  const [adjustment, setAdjustment] = useState('');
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
    return {
      receipts: json.data?.receipts ?? [],
      deposits: json.data?.deposits ?? [],
      bankAccounts: json.data?.bankAccounts ?? [],
      cashBalances: json.data?.cashBalances ?? [],
    };
  }, []);

  const showList = useCallback((list: DepositList | null) => {
    setReceipts(list?.receipts ?? []);
    setDeposits(list?.deposits ?? []);
    setSelectedIds([]);
    if (list) {
      setBankAccounts(list.bankAccounts);
      setCashBalances(list.cashBalances);
    }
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

  const picked = useMemo(() => receipts.filter((row) => selectedIds.includes(row.receiptId)), [receipts, selectedIds]);
  const pickedFils = picked.reduce((sum, row) => sum + row.amountFils, 0);
  const pickedOneCash = new Set(picked.map((row) => row.cashAccountId)).size <= 1;
  const allPicked = receipts.length > 0 && picked.length === receipts.length;

  const receiptsFils = depositRows.reduce((sum, row) => sum + row.amountFils, 0);
  const autoFils = autoAdjustmentFils(receiptsFils);
  const parsedAdjustment = parseAdjustment(adjustment);
  const adjustmentFils = parsedAdjustment.ok ? parsedAdjustment.fils : 0;
  const totalFils = receiptsFils + adjustmentFils;
  const cashNow = cashBalances.find((account) => account.id === depositRows[0]?.cashAccountId)?.balanceFils ?? null;
  const shortOfCash = cashNow != null && totalFils > cashNow;
  const amountProblem = !parsedAdjustment.ok
    ? parsedAdjustment.error
    : depositTotalProblem(receiptsFils, adjustmentFils)
      ?? (shortOfCash ? `Petty cash has only ${formatMoney(cashNow)}. Lower the adjustment or select fewer invoices.` : null);
  const roundDownFils = roundDownAdjustmentFils(receiptsFils);
  const canRoundDown = shortOfCash && roundDownFils != null && roundDownFils !== adjustmentFils && receiptsFils + roundDownFils <= cashNow;
  const bankLabel = bankAccounts.find((account) => account.id === bankId)?.label;
  const lastReceiptDate = depositRows.reduce((last, row) => (row.receiptDate > last ? row.receiptDate : last), '');

  function chooseStatus(next: Status) {
    if (next === status) return;
    setListReady(false);
    setSelectedIds([]);
    setOpenDepositId('');
    setStatus(next);
  }

  function togglePicked(receiptId: string) {
    setSelectedIds((current) => (
      current.includes(receiptId) ? current.filter((id) => id !== receiptId) : [...current, receiptId]
    ));
  }

  function openDeposit(rows: PettyCashReceiptRow[]) {
    setDepositRows(rows);
    setAdjustment(filsToDecimalString(autoAdjustmentFils(rows.reduce((sum, row) => sum + row.amountFils, 0))));
    setBankId(bankAccounts.length === 1 ? bankAccounts[0].id : '');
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
        // Someone else may have deposited or voided one meanwhile, so the list behind shows how it is now.
        const list = await load(status);
        if (list) showList(list);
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
    if (depositRows.length === 0 || saving) return;
    if (amountProblem) {
      toast.error(amountProblem);
      return;
    }
    if (!bankId) {
      toast.error('Choose the bank the money was deposited to.');
      return;
    }
    if (!date) {
      toast.error('Enter the deposit date.');
      return;
    }
    const body = {
      receiptIds: depositRows.map((row) => row.receiptId),
      adjustment: adjustment.trim(),
      bankAccountId: bankId,
      date,
    };
    if (await post('/api/accounting/deposits', body, `${formatMoney(totalFils)} deposited`)) setDepositRows([]);
  }

  async function cancelDeposit() {
    if (!cancelTarget || saving) return;
    if (await post(`/api/accounting/deposits/${cancelTarget.id}/cancel`, {}, 'Deposit cancelled')) {
      setCancelTarget(null);
    }
  }

  const deposited = status === 'DEPOSITED';
  const depositTotals = deposits.reduce(
    (sum, row) => ({ receipts: sum.receipts + row.receiptsFils, adjustment: sum.adjustment + row.adjustmentFils, amount: sum.amount + row.amountFils }),
    { receipts: 0, adjustment: 0, amount: 0 },
  );

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Deposit</h1>
        <p className="text-sm text-muted-foreground">Invoice payments received in petty cash. Select one or more to move them into a bank account together.</p>
        {cashBalances.map((account) => (
          <p key={account.id} className="mt-1 text-sm text-foreground">
            {account.name}: <span className="font-medium tabular-nums"><BalanceAmount fils={account.balanceFils} /></span>
            <span className="text-muted-foreground"> in the ledger now, manual journal entries included{account.balanceFils < 0 ? '. A minus (-) means more went out than came in' : ''}</span>
          </p>
        ))}
      </div>
      <div className="flex min-h-9 flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant={deposited ? 'outline' : 'default'} onClick={() => chooseStatus('WAITING')}>To deposit</Button>
        <Button type="button" size="sm" variant={deposited ? 'default' : 'outline'} onClick={() => chooseStatus('DEPOSITED')}>Deposited</Button>
        {picked.length > 0 ? (
          <div className="ml-auto flex flex-wrap items-center gap-3">
            <span className="text-sm text-muted-foreground">
              {picked.length} selected · <span className="font-semibold tabular-nums text-foreground">{formatMoney(pickedFils)}</span>
            </span>
            {pickedOneCash ? (
              <Button type="button" onClick={() => openDeposit(picked)}>Deposit selected</Button>
            ) : (
              <span className="text-sm text-destructive">Select payments from one petty cash account.</span>
            )}
          </div>
        ) : null}
      </div>
      <Card>
        <CardContent className="p-0">
          {deposited ? (
            <ListTable>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th data-list-aside="" className="w-12 px-3 py-2 font-medium">SL</th>
                    <th className="px-3 py-2 font-medium">Invoices</th>
                    <th className="whitespace-nowrap px-3 py-2 text-right font-medium">Invoice Amount</th>
                    <th className="whitespace-nowrap px-3 py-2 text-right font-medium">Adjustment Amount</th>
                    <th className="whitespace-nowrap px-3 py-2 text-right font-medium">Total Amount</th>
                    <th className="px-3 py-2 font-medium">Bank</th>
                    <th className="px-3 py-2 font-medium">Date</th>
                    <RowActionsHead />
                  </tr>
                </thead>
                <tbody>
                  {!listReady ? (
                    <tr><td className="px-3 py-4 text-muted-foreground" colSpan={8}>Loading…</td></tr>
                  ) : deposits.length === 0 ? (
                    <tr><td className="px-3 py-4 text-muted-foreground" colSpan={8}>Nothing deposited yet.</td></tr>
                  ) : deposits.map((row, index) => {
                    const open = openDepositId === row.id;
                    return (
                      <Fragment key={row.id}>
                        <tr className="border-b border-border/70 align-top last:border-0">
                          <td className="px-3 py-2.5 tabular-nums">{index + 1}</td>
                          <td className="min-w-48 px-3 py-2.5">
                            {row.items.length === 1 ? (
                              <span className="font-medium">{row.items[0].invoiceNumber}</span>
                            ) : (
                              <button
                                type="button"
                                className="flex items-start gap-1 text-left font-medium hover:underline"
                                aria-expanded={open}
                                title={open ? 'Hide the amounts' : 'Show the amount of each invoice'}
                                onClick={() => setOpenDepositId(open ? '' : row.id)}
                              >
                                <InvoiceNumbers numbers={row.items.map((item) => item.invoiceNumber)} />
                                <ChevronRight className={cn('mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
                              </button>
                            )}
                            <div className="text-xs text-muted-foreground">{customerNames(row.items.map((item) => item.customerName))}</div>
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{formatMoney(row.receiptsFils)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{signedMoney(row.adjustmentFils)}</td>
                          <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{formatMoney(row.amountFils)}</td>
                          <td className="whitespace-nowrap px-3 py-2.5">{row.bankName}</td>
                          <td className="whitespace-nowrap px-3 py-2.5">{formatDate(row.date)}</td>
                          <RowActionsCell
                            actions={[{ label: 'Cancel deposit', icon: Undo2, tone: 'danger', onClick: () => setCancelTarget(row) }]}
                          />
                        </tr>
                        {open ? row.items.map((item) => (
                          <tr key={item.receiptId} className="border-b border-border/40 bg-muted/30 text-muted-foreground">
                            <td />
                            <td className="px-3 py-1.5">{item.invoiceNumber} · {item.customerName}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(item.amountFils)}</td>
                            <td colSpan={5} />
                          </tr>
                        )) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
                {listReady && deposits.length > 1 ? (
                  <tfoot>
                    <tr className="border-t border-border font-semibold">
                      <td className="px-3 py-2" colSpan={2}>Total</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatMoney(depositTotals.receipts)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{signedMoney(depositTotals.adjustment)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatMoney(depositTotals.amount)}</td>
                      <td colSpan={3} />
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </ListTable>
          ) : (
            <ListTable>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th data-list-aside="" className="w-10 px-3 py-2">
                      {receipts.length > 0 ? (
                        <input
                          type="checkbox"
                          aria-label="Select all"
                          checked={allPicked}
                          ref={(element) => {
                            if (element) element.indeterminate = picked.length > 0 && !allPicked;
                          }}
                          onChange={() => setSelectedIds(allPicked ? [] : receipts.map((row) => row.receiptId))}
                        />
                      ) : null}
                    </th>
                    <th data-list-aside="" className="w-12 px-3 py-2 font-medium">SL</th>
                    <th className="px-3 py-2 font-medium">Invoice No</th>
                    <th className="px-3 py-2 font-medium">Customer name</th>
                    <th className="px-3 py-2 font-medium">Received</th>
                    <th className="px-3 py-2 text-right font-medium">Amount</th>
                    <RowActionsHead />
                  </tr>
                </thead>
                <tbody>
                  {!listReady ? (
                    <tr><td className="px-3 py-4 text-muted-foreground" colSpan={7}>Loading…</td></tr>
                  ) : receipts.length === 0 ? (
                    <tr><td className="px-3 py-4 text-muted-foreground" colSpan={7}>No petty cash payments to deposit.</td></tr>
                  ) : receipts.map((row, index) => (
                    <tr
                      key={row.receiptId}
                      className="cursor-pointer border-b border-border/70 last:border-0 hover:bg-muted/40"
                      onClick={() => togglePicked(row.receiptId)}
                    >
                      <td className="px-3 py-2" onClick={(event) => event.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${row.invoiceNumber}`}
                          checked={selectedIds.includes(row.receiptId)}
                          onChange={() => togglePicked(row.receiptId)}
                        />
                      </td>
                      <td className="px-3 py-2 tabular-nums">{index + 1}</td>
                      <td className="whitespace-nowrap px-3 py-2">{row.invoiceNumber}</td>
                      <td className="px-3 py-2">{row.customerName}</td>
                      <td className="whitespace-nowrap px-3 py-2">{formatDate(row.receiptDate)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatMoney(row.amountFils)}</td>
                      <RowActionsCell
                        actions={[picked.length === 0 && { label: 'Deposit', icon: Landmark, onClick: () => openDeposit([row]) }]}
                      />
                    </tr>
                  ))}
                </tbody>
              </table>
            </ListTable>
          )}
        </CardContent>
      </Card>

      <Modal
        isOpen={depositRows.length > 0}
        onClose={() => { if (!saving) setDepositRows([]); }}
        title="Deposit to bank"
        description={depositRows.length === 1 ? `${depositRows[0].customerName} · ${depositRows[0].invoiceNumber}` : `${depositRows.length} invoices`}
        size="md"
        actions={(
          <>
            <Button type="button" variant="outline" disabled={saving} onClick={() => setDepositRows([])}>Close</Button>
            <Button type="button" disabled={saving || amountProblem != null} onClick={() => void saveDeposit()}>
              {saving ? 'Saving…' : `Deposit ${formatMoney(totalFils)}`}
            </Button>
          </>
        )}
      >
        {depositRows.length > 0 ? (
          <div className="space-y-4 text-sm">
            <MoneyDirectionBadge type="RECEIVABLE" />
            {depositRows.length > 1 ? (
              <ul className="max-h-40 divide-y divide-border/70 overflow-auto rounded-md border border-border">
                {depositRows.map((row) => (
                  <li key={row.receiptId} className="flex items-center justify-between gap-3 px-3 py-1.5">
                    <span className="min-w-0 truncate">
                      {row.invoiceNumber} <span className="text-muted-foreground">{row.customerName}</span>
                    </span>
                    <span className="tabular-nums">{formatMoney(row.amountFils)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="space-y-2 rounded-md border border-border p-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Invoice total</span>
                <span className="px-3 tabular-nums">{formatMoney(receiptsFils)}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="deposit-adjustment" className="text-muted-foreground">Adjustment</label>
                <div className="flex items-center gap-2">
                  {!parsedAdjustment.ok || adjustmentFils !== autoFils ? (
                    <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => setAdjustment(filsToDecimalString(autoFils))}>
                      Auto {formatMoney(autoFils)}
                    </Button>
                  ) : null}
                  <Input
                    id="deposit-adjustment"
                    className="h-9 w-32 text-right tabular-nums"
                    autoComplete="off"
                    aria-invalid={amountProblem != null}
                    aria-describedby="deposit-adjustment-help"
                    disabled={saving}
                    value={adjustment}
                    onChange={(event) => setAdjustment(event.target.value)}
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-border pt-2 text-base font-semibold">
                <span>Total to bank</span>
                <span className="px-3 tabular-nums">{formatMoney(totalFils)}</span>
              </div>
              <p id="deposit-adjustment-help" className={amountProblem ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                {amountProblem ?? 'The adjustment is petty cash money added to make a full ten. Use a minus, like -3, to keep that much in petty cash.'}
              </p>
              {canRoundDown ? (
                <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => setAdjustment(filsToDecimalString(roundDownFils))}>
                  Use {formatMoney(roundDownFils)} and deposit {formatMoney(receiptsFils + roundDownFils)}
                </Button>
              ) : null}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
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
                <DateField className="mt-1 w-full" min={lastReceiptDate} max={dubaiTodayYmd()} value={date} onChange={(event) => setDate(event.target.value)} />
              </label>
            </div>
            <dl className="space-y-1.5 rounded-md bg-muted/40 px-3 py-2.5">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-muted-foreground">Out of {depositRows[0].cashAccountName}</dt>
                <dd className="tabular-nums">{formatMoney(totalFils)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-muted-foreground">Into {bankLabel ?? 'the bank you choose'}</dt>
                <dd className="tabular-nums">{formatMoney(totalFils)}</dd>
              </div>
              {cashNow != null ? (
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">Petty cash now {formatMoney(cashNow)}, after this</dt>
                  <dd className={cn('tabular-nums', shortOfCash && 'text-destructive')}>{formatMoney(cashNow - totalFils)}</dd>
                </div>
              ) : null}
            </dl>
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
          {cancelTarget ? `${formatMoney(cancelTarget.amountFils)} goes back from ${cancelTarget.bankName} to ${cancelTarget.cashAccountName}, dated ${formatDate(cancelTarget.date)} like the deposit${cancelTarget.adjustmentFils === 0 ? '' : ', adjustment included'}. ${cancelTarget.items.length > 1 ? `The ${cancelTarget.items.length} invoices` : 'It'} can be deposited again.` : null}
        </p>
      </Modal>
    </div>
  );
}
