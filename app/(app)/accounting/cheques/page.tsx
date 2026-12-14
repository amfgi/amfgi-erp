'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';

import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { Card, CardContent } from '@/components/ui/shadcn/card';
import { formatMoney } from '@/lib/accounting/rules';
import { DateField } from '@/components/ui/DateField';
import { formatDate } from '@/lib/utils/formatters';
type ChequeStatus = 'PENDING' | 'CLEARED' | 'VOID' | 'BOUNCED';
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
  bankAccountId: string;
  bankName: string;
  amountFils: number;
  status: ChequeStatus;
  clearedOn: string | null;
  bouncedOn: string | null;
};
type BankOption = { id: string; name: string };

function dubaiToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date());
}

function typeLabel(type: ChequeType): string {
  return type === 'PAYABLE' ? 'Payable' : 'Receivable';
}

function statusLabel(status: ChequeStatus): string {
  if (status === 'PENDING') return 'Pending';
  if (status === 'CLEARED') return 'Cleared';
  if (status === 'BOUNCED') return 'Bounced';
  return 'Void';
}

export default function ChequesPage() {
  const [rows, setRows] = useState<ChequeRow[]>([]);
  const [banks, setBanks] = useState<BankOption[]>([]);
  const [listReady, setListReady] = useState(false);
  const [type, setType] = useState<ChequeFilter>('ALL');
  const [bankId, setBankId] = useState('');
  const [selected, setSelected] = useState<ChequeRow | null>(null);
  const [outcome, setOutcome] = useState<'CLEAR' | 'BOUNCE'>('CLEAR');
  const [eventDate, setEventDate] = useState(dubaiToday);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (nextType: ChequeFilter) => {
    const res = await fetch(`/api/accounting/cheques?type=${nextType}`, { cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(json.error ?? 'Could not load cheques');
      return null;
    }
    const nextRows = (json.data?.rows ?? []) as ChequeRow[];
    const nextBanks = (json.data?.banks ?? []) as BankOption[];
    return { rows: nextRows, banks: nextBanks };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setListReady(false);
      void load(type).then((result) => {
        if (cancelled) return;
        if (!result) {
          setRows([]);
          setBanks([]);
          setBankId('');
          setListReady(true);
          return;
        }
        setRows(result.rows);
        setBanks(result.banks);
        setBankId((current) => (current && result.banks.some((bank) => bank.id === current) ? current : ''));
        setListReady(true);
      }).catch(() => {
        if (cancelled) return;
        toast.error('Could not load cheques');
        setRows([]);
        setBanks([]);
        setListReady(true);
      });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [load, type]);

  const visibleRows = useMemo(
    () => (bankId ? rows.filter((row) => row.bankAccountId === bankId) : rows),
    [bankId, rows],
  );

  function openCheque(row: ChequeRow) {
    setSelected(row);
    setOutcome('CLEAR');
    setEventDate(dubaiToday());
  }

  async function saveOutcome() {
    if (!selected || selected.status !== 'PENDING') return;
    setSaving(true);
    try {
      const res = await fetch(`/api/accounting/cheques/${selected.id}/settle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outcome, date: eventDate, type: selected.type }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error ?? 'Could not update the cheque');
        return;
      }
      toast.success(outcome === 'CLEAR' ? 'Cheque cleared' : 'Cheque bounced');
      setSelected(null);
      await load(type);
    } finally {
      setSaving(false);
    }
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
        <label className="text-sm text-muted-foreground">Bank
          <select
            className="mt-1 flex h-9 w-56 rounded-md border border-border bg-background px-3 text-sm text-foreground"
            value={bankId}
            onChange={(event) => setBankId(event.target.value)}
          >
            <option value="">All</option>
            {banks.map((bank) => <option key={bank.id} value={bank.id}>{bank.name}</option>)}
          </select>
        </label>
      </div>
      <Card>
        <CardContent className="overflow-auto p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="px-3 py-2 font-medium">Issue date</th>
                <th className="px-3 py-2 font-medium">Type</th>
                <th className="px-3 py-2 font-medium">Cheque</th>
                <th className="px-3 py-2 font-medium">Party</th>
                <th className="px-3 py-2 font-medium">Document</th>
                <th className="px-3 py-2 font-medium">Bank</th>
                <th className="px-3 py-2 text-right font-medium">Amount</th>
                <th className="px-3 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {!listReady ? (
                <tr><td className="px-3 py-4 text-muted-foreground" colSpan={8}>Loading…</td></tr>
              ) : visibleRows.length === 0 ? (
                <tr><td className="px-3 py-4 text-muted-foreground" colSpan={8}>No cheques yet.</td></tr>
              ) : visibleRows.map((row) => (
                <tr
                  key={row.id}
                  className="cursor-pointer border-b border-border/70 hover:bg-muted/40"
                  onClick={() => openCheque(row)}
                >
                  <td className="px-3 py-2">{formatDate(row.issueDate)}</td>
                  <td className="px-3 py-2">{typeLabel(row.type)}</td>
                  <td className="px-3 py-2">{row.chequeNumber}</td>
                  <td className="px-3 py-2">{row.partyName}</td>
                  <td className="px-3 py-2">{row.documentNumber}</td>
                  <td className="px-3 py-2">{row.bankName}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatMoney(row.amountFils)}</td>
                  <td className="px-3 py-2">{statusLabel(row.status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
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
        ) : (
          <Button type="button" variant="outline" onClick={() => setSelected(null)}>Close</Button>
        )}
      >
        {selected ? (
          <div className="space-y-3 text-sm">
            <dl className="grid grid-cols-2 gap-2">
              <div>
                <dt className="text-muted-foreground">Bank</dt>
                <dd>{selected.bankName}</dd>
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
                  <DateField className="mt-1 w-44" value={eventDate} onChange={(event) => setEventDate(event.target.value)} />
                </label>
                <label className="block text-muted-foreground">Result
                  <select
                    className="mt-1 flex h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground"
                    value={outcome}
                    onChange={(event) => setOutcome(event.target.value === 'BOUNCE' ? 'BOUNCE' : 'CLEAR')}
                  >
                    <option value="CLEAR">Clear</option>
                    <option value="BOUNCE">Bounce</option>
                  </select>
                </label>
              </>
            ) : (
              <p className="text-muted-foreground">
                {selected.status === 'CLEARED' && selected.clearedOn ? `Cashed on ${formatDate(selected.clearedOn)}.` : null}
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
