'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import { useSession } from 'next-auth/react';
import toast from 'react-hot-toast';

import ChequeBankFilter from '@/components/accounting/ChequeBankFilter';
import ChequeExportMenu from '@/components/accounting/ChequeExportMenu';
import MoneyDirectionBadge from '@/components/accounting/MoneyDirectionBadge';
import PaymentAccountSelect from '@/components/accounting/PaymentAccountSelect';
import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { Card, CardContent } from '@/components/ui/shadcn/card';
import { matchesChequeBankFilter, NOT_DEPOSITED } from '@/lib/accounting/chequeBankFilter';
import type { ChequeExportInput } from '@/lib/accounting/chequeExport';
import { byLabel, type PaymentAccountOption } from '@/lib/accounting/paymentAccountOptions';
import { formatMoney } from '@/lib/accounting/rules';
import { DateField } from '@/components/ui/DateField';
import { openOnDoubleClick, RowActionsCell, RowActionsHead } from '@/components/ui/RowActions';
import { ListTable, TuckedCells } from '@/components/ui/ListTable';
import { formatDate } from '@/lib/utils/formatters';
const CHEQUE_STATUSES = ['PENDING', 'CLEARED', 'BOUNCED', 'VOID'] as const;
type ChequeStatus = (typeof CHEQUE_STATUSES)[number];
type ChequeType = 'PAYABLE' | 'RECEIVABLE';
type ChequeFilter = 'ALL' | ChequeType;
type ChequeRow = {
  id: string;
  type: ChequeType;
  date: string;
  issueDate: string;
  chequeNumber: string;
  partyName: string;
  documentNumber: string;
  bankAccountId: string | null;
  bankName: string | null;
  amountFils: number;
  status: ChequeStatus;
  clearedOn: string | null;
  bouncedOn: string | null;
};
type ChequeList = { rows: ChequeRow[]; bankAccounts: PaymentAccountOption[]; filterAccounts: PaymentAccountOption[]; bankFilter: string[] };

function dubaiToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date());
}

function bankLabel(row: ChequeRow): string {
  if (row.bankName) return row.bankName;
  return row.status === 'PENDING' ? 'Not deposited yet' : '—';
}

function typeLabel(type: ChequeFilter): string {
  if (type === 'ALL') return 'All';
  return type === 'PAYABLE' ? 'Payable' : 'Receivable';
}

function statusLabel(status: ChequeStatus): string {
  if (status === 'PENDING') return 'Pending';
  if (status === 'CLEARED') return 'Cleared';
  if (status === 'BOUNCED') return 'Bounced';
  return 'Void';
}

export default function ChequesPage() {
  const { data: session } = useSession();
  const [rows, setRows] = useState<ChequeRow[]>([]);
  const [bankAccounts, setBankAccounts] = useState<PaymentAccountOption[]>([]);
  const [filterAccounts, setFilterAccounts] = useState<PaymentAccountOption[]>([]);
  const [listReady, setListReady] = useState(false);
  const [type, setType] = useState<ChequeFilter>('ALL');
  const [status, setStatus] = useState<'ALL' | ChequeStatus>('ALL');
  const [bankFilter, setBankFilter] = useState<string[]>([]);
  const bankFilterTouched = useRef(false);
  const bankFilterSave = useRef<Promise<void>>(Promise.resolve());
  const [selected, setSelected] = useState<ChequeRow | null>(null);
  const [outcome, setOutcome] = useState<'CLEAR' | 'BOUNCE'>('CLEAR');
  const [eventDate, setEventDate] = useState(dubaiToday);
  const [clearBankId, setClearBankId] = useState('');
  const [undoing, setUndoing] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (nextType: ChequeFilter) => {
    const res = await fetch(`/api/accounting/cheques?type=${nextType}`, { cache: 'no-store' }).catch(() => null);
    const json = await res?.json().catch(() => ({}));
    if (!res?.ok) {
      toast.error(json?.error ?? 'Could not load cheques');
      return null;
    }
    const list: ChequeList = {
      rows: json.data?.rows ?? [],
      bankAccounts: json.data?.bankAccounts ?? [],
      filterAccounts: json.data?.filterAccounts ?? [],
      bankFilter: json.data?.bankFilter ?? [],
    };
    return list;
  }, []);

  const showList = useCallback((list: ChequeList) => {
    setRows(list.rows);
    setBankAccounts(list.bankAccounts);
    setFilterAccounts(list.filterAccounts);
    if (!bankFilterTouched.current) setBankFilter(list.bankFilter);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setListReady(false);
      void load(type).then((result) => {
        if (cancelled) return;
        if (!result) {
          setRows([]);
          setListReady(true);
          return;
        }
        showList(result);
        setListReady(true);
      }).catch(() => {
        if (cancelled) return;
        toast.error('Could not load cheques');
        setRows([]);
        setListReady(true);
      });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [load, showList, type]);

  // Accounts that can no longer be posted to stay in the filter while a cheque still names them.
  const bankOptions = useMemo(() => {
    const options = new Map(filterAccounts.map((account) => [account.id, account]));
    for (const row of rows) {
      if (row.bankAccountId && row.bankName && !options.has(row.bankAccountId)) {
        options.set(row.bankAccountId, { id: row.bankAccountId, label: row.bankName, searchText: row.bankName });
      }
    }
    return [...options.values()].sort(byLabel);
  }, [filterAccounts, rows]);

  const visibleRows = useMemo(
    () => rows.filter((row) => matchesChequeBankFilter(row, bankFilter) && (status === 'ALL' || row.status === status)),
    [bankFilter, rows, status],
  );

  const exportInput = useMemo<ChequeExportInput | null>(() => {
    if (!listReady || visibleRows.length === 0) return null;
    const banks = bankOptions.filter((option) => bankFilter.includes(option.id)).map((option) => option.label);
    if (bankFilter.includes(NOT_DEPOSITED)) banks.push('Not deposited yet');
    return {
      companyName: session?.user?.activeCompanyName ?? '',
      typeFilter: typeLabel(type),
      bankFilter: banks.join(', ') || 'All',
      statusFilter: status === 'ALL' ? 'All' : statusLabel(status),
      date: dubaiToday(),
      rows: visibleRows.map((row) => ({
        issueDate: row.issueDate,
        type: row.type,
        chequeNumber: row.chequeNumber,
        party: row.partyName,
        invoiceNumber: row.documentNumber,
        bank: bankLabel(row),
        amountFils: row.amountFils,
        status: statusLabel(row.status),
      })),
    };
  }, [bankFilter, bankOptions, listReady, session?.user?.activeCompanyName, status, type, visibleRows]);

  // A received cheque always names its deposit bank. An issued cheque keeps its own bank unless that account is closed to posting.
  const needsBank = selected?.status === 'PENDING' && outcome === 'CLEAR'
    && (selected.type === 'RECEIVABLE' || !bankAccounts.some((account) => account.id === selected.bankAccountId));

  // The server takes a day from the cheque date and the day it was recorded, whichever is later, up to today.
  const earliestDate = selected ? (selected.date > selected.issueDate ? selected.date : selected.issueDate) : undefined;

  function chooseBanks(next: string[]) {
    bankFilterTouched.current = true;
    setBankFilter(next);
    // One save at a time, so the last choice is the one that stays.
    bankFilterSave.current = bankFilterSave.current.then(async () => {
      const res = await fetch('/api/accounting/cheques/bank-filter', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bankIds: next }),
      }).catch(() => null);
      if (!res?.ok) toast.error('Could not save the bank filter');
    });
  }

  function openCheque(row: ChequeRow) {
    setSelected(row);
    setUndoing(false);
    setOutcome('CLEAR');
    setEventDate(dubaiToday());
    setClearBankId(row.bankAccountId && bankAccounts.some((account) => account.id === row.bankAccountId) ? row.bankAccountId : '');
  }

  async function send(path: string, body: unknown, done: string) {
    if (!selected) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/accounting/cheques/${selected.id}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).catch(() => null);
      const json = await res?.json().catch(() => ({}));
      if (!res?.ok) {
        toast.error(json?.error ?? 'Could not update the cheque');
        return;
      }
      toast.success(done);
      setSelected(null);
      const result = await load(type);
      if (result) showList(result);
    } finally {
      setSaving(false);
    }
  }

  async function undoClear() {
    if (!selected || selected.status !== 'CLEARED' || saving) return;
    await send('undo-clear', { type: selected.type }, 'Cheque is pending again');
  }

  async function saveOutcome() {
    if (!selected || selected.status !== 'PENDING') return;
    if (needsBank && !clearBankId) {
      toast.error(selected.type === 'RECEIVABLE' ? 'Choose the bank this cheque was deposited to.' : 'Choose the bank this cheque was paid from.');
      return;
    }
    await send('settle', {
      outcome,
      date: eventDate,
      type: selected.type,
      bankAccountId: needsBank ? clearBankId : undefined,
    }, outcome === 'CLEAR' ? 'Cheque cleared' : 'Cheque bounced');
  }

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Cheques</h1>
        <p className="text-sm text-muted-foreground">Newest cheque first. Open a cheque to record when it was cashed, or when it bounced.</p>
      </div>
      <div className="flex flex-wrap gap-3">
        <label className="text-sm text-muted-foreground">Type
          <select
            className="mt-1 flex h-9 w-44 rounded-md border border-border bg-background px-3 text-sm text-foreground"
            value={type}
            onChange={(event) => {
              const next = event.target.value;
              setType(next === 'PAYABLE' || next === 'RECEIVABLE' ? next : 'ALL');
            }}
          >
            <option value="ALL">All</option>
            <option value="PAYABLE">Payable</option>
            <option value="RECEIVABLE">Receivable</option>
          </select>
        </label>
        <div className="text-sm text-muted-foreground">Bank
          <ChequeBankFilter options={bankOptions} value={bankFilter} onChange={chooseBanks} />
        </div>
        <label className="text-sm text-muted-foreground">Status
          <select
            className="mt-1 flex h-9 w-44 rounded-md border border-border bg-background px-3 text-sm text-foreground"
            value={status}
            onChange={(event) => setStatus(CHEQUE_STATUSES.find((item) => item === event.target.value) ?? 'ALL')}
          >
            <option value="ALL">All</option>
            {CHEQUE_STATUSES.map((item) => <option key={item} value={item}>{statusLabel(item)}</option>)}
          </select>
        </label>
        <div className="ml-auto self-end">
          <ChequeExportMenu input={exportInput} />
        </div>
      </div>
      <Card>
        <CardContent className="p-0">
          <ListTable>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="list-tuck whitespace-nowrap px-3 py-2 font-medium">Issue date</th>
                  <th className="px-3 py-2 font-medium">Type</th>
                  <th data-list-title="" className="px-3 py-2 font-medium">Cheque No</th>
                  <th className="px-3 py-2 font-medium">Party</th>
                  <th className="px-3 py-2 font-medium">Invoice No</th>
                  <th className="px-3 py-2 font-medium">Bank</th>
                  <th className="px-3 py-2 text-right font-medium">Amount</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <RowActionsHead />
                </tr>
              </thead>
              <tbody>
                {!listReady ? (
                  <tr><td className="px-3 py-4 text-muted-foreground" colSpan={9}>Loading…</td></tr>
                ) : visibleRows.length === 0 ? (
                  <tr><td className="px-3 py-4 text-muted-foreground" colSpan={9}>{rows.length === 0 ? 'No cheques yet.' : 'No cheques for these filters.'}</td></tr>
                ) : visibleRows.map((row) => (
                  <tr
                    key={row.id}
                    className="cursor-pointer border-b border-border/70 hover:bg-muted/40"
                    {...openOnDoubleClick(() => openCheque(row))}
                  >
                    <td className="list-tuck whitespace-nowrap px-3 py-2">{formatDate(row.issueDate)}</td>
                    <td className="px-3 py-2"><MoneyDirectionBadge type={row.type} /></td>
                    <td className="px-3 py-2">
                      {row.chequeNumber}
                      <TuckedCells items={[{ label: 'Issue date', value: formatDate(row.issueDate) }]} />
                    </td>
                    <td className="px-3 py-2">{row.partyName}</td>
                    <td className="px-3 py-2">{row.documentNumber}</td>
                    <td className={`px-3 py-2 ${row.bankName ? '' : 'text-muted-foreground'}`}>{bankLabel(row)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatMoney(row.amountFils)}</td>
                    <td className="px-3 py-2">{statusLabel(row.status)}</td>
                    <RowActionsCell actions={[{ label: 'View', icon: Eye, onClick: () => openCheque(row) }]} />
                  </tr>
                ))}
              </tbody>
            </table>
          </ListTable>
        </CardContent>
      </Card>

      <Modal
        isOpen={selected != null}
        onClose={() => { if (!saving) setSelected(null); }}
        title={selected ? `Cheque ${selected.chequeNumber}` : 'Cheque'}
        description={selected ? `${selected.partyName} · ${selected.documentNumber}` : undefined}
        size="sm"
        actions={selected?.status === 'PENDING' ? (
          <Button type="button" disabled={saving} onClick={() => void saveOutcome()}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        ) : undoing ? (
          <>
            <Button type="button" variant="outline" disabled={saving} onClick={() => setUndoing(false)}>Keep it</Button>
            <Button type="button" variant="destructive" disabled={saving} onClick={() => void undoClear()}>{saving ? 'Saving…' : 'Undo clear'}</Button>
          </>
        ) : (
          <>
            {selected?.status === 'CLEARED' ? <Button type="button" variant="outline" onClick={() => setUndoing(true)}>Undo clear</Button> : null}
            <Button type="button" variant="outline" onClick={() => setSelected(null)}>Close</Button>
          </>
        )}
      >
        {selected ? (
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <MoneyDirectionBadge type={selected.type} />
              <span className="text-muted-foreground">
                {selected.type === 'RECEIVABLE' ? 'Received from a customer' : 'Issued to a supplier'}
              </span>
            </div>
            <dl className="grid grid-cols-2 gap-2">
              <div>
                <dt className="text-muted-foreground">Bank</dt>
                <dd>{bankLabel(selected)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Amount</dt>
                <dd className="tabular-nums">{formatMoney(selected.amountFils)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Cheque date</dt>
                <dd>{formatDate(selected.date)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Status</dt>
                <dd>{statusLabel(selected.status)}</dd>
              </div>
            </dl>
            {selected.status === 'PENDING' ? (
              <>
                <label className="block text-muted-foreground">
                  {outcome === 'CLEAR' ? 'Cashed on' : 'Bounced on'}
                  <DateField className="mt-1 w-44" min={earliestDate} max={dubaiToday()} value={eventDate} onChange={(event) => setEventDate(event.target.value)} />
                </label>
                <fieldset>
                  <legend className="text-muted-foreground">Result</legend>
                  <div className="mt-1 flex h-9 items-center gap-6 text-foreground">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input type="radio" name="cheque-outcome" checked={outcome === 'CLEAR'} onChange={() => setOutcome('CLEAR')} />
                      Clear
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input type="radio" name="cheque-outcome" checked={outcome === 'BOUNCE'} onChange={() => setOutcome('BOUNCE')} />
                      Bounce
                    </label>
                  </div>
                </fieldset>
                {needsBank ? (
                  <div className="text-muted-foreground">
                    {selected.type === 'RECEIVABLE' ? 'Deposited to' : 'Paid from'}
                    <div className="mt-1">
                      <PaymentAccountSelect
                        items={bankAccounts}
                        value={clearBankId}
                        onChange={setClearBankId}
                        placeholder="Choose a bank"
                        className="h-9 w-full"
                      />
                    </div>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="text-muted-foreground">
                {selected.status === 'CLEARED' && selected.clearedOn ? `Cashed on ${formatDate(selected.clearedOn)}.` : null}
                {undoing ? ` The bank entry is reversed on that date and the cheque goes back to pending. ${selected.type === 'RECEIVABLE' ? 'You choose the bank again when you clear it.' : ''}` : null}
                {selected.status === 'BOUNCED' && selected.bouncedOn ? `Bounced on ${formatDate(selected.bouncedOn)}.` : null}
                {selected.status === 'VOID' ? 'This cheque was voided.' : null}
              </p>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
