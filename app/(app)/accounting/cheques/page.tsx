'use client';

import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';

import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { Card, CardContent } from '@/components/ui/shadcn/card';
import { Input } from '@/components/ui/shadcn/input';
import { formatMoney } from '@/lib/accounting/rules';

type ChequeStatus = 'PENDING' | 'CLEARED' | 'VOID' | 'BOUNCED';
type ChequeRow = {
  id: string;
  paymentId: string;
  date: string;
  chequeNumber: string;
  supplierName: string;
  receiptNumber: string;
  bankName: string;
  amountFils: number;
  status: ChequeStatus;
  clearedOn: string | null;
  bouncedOn: string | null;
};

function dubaiToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date());
}

function statusLabel(status: ChequeStatus): string {
  if (status === 'PENDING') return 'Pending';
  if (status === 'CLEARED') return 'Cleared';
  if (status === 'BOUNCED') return 'Bounced';
  return 'Void';
}

export default function ChequesPage() {
  const [rows, setRows] = useState<ChequeRow[]>([]);
  const [selected, setSelected] = useState<ChequeRow | null>(null);
  const [outcome, setOutcome] = useState<'CLEAR' | 'BOUNCE'>('CLEAR');
  const [eventDate, setEventDate] = useState(dubaiToday);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/accounting/cheques', { cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(json.error ?? 'Could not load cheques');
      return;
    }
    setRows(json.data ?? []);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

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
        body: JSON.stringify({ outcome, date: eventDate }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error ?? 'Could not update the cheque');
        return;
      }
      toast.success(outcome === 'CLEAR' ? 'Cheque cleared' : 'Cheque bounced');
      setSelected(null);
      await load();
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
      <Card>
        <CardContent className="overflow-auto p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="px-3 py-2 font-medium">Date</th>
                <th className="px-3 py-2 font-medium">Cheque</th>
                <th className="px-3 py-2 font-medium">Supplier</th>
                <th className="px-3 py-2 font-medium">Receipt</th>
                <th className="px-3 py-2 font-medium">Bank</th>
                <th className="px-3 py-2 text-right font-medium">Amount</th>
                <th className="px-3 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td className="px-3 py-4 text-muted-foreground" colSpan={7}>No cheques yet.</td></tr>
              ) : rows.map((row) => (
                <tr
                  key={row.id}
                  className="cursor-pointer border-b border-border/70 hover:bg-muted/40"
                  onClick={() => openCheque(row)}
                >
                  <td className="px-3 py-2">{row.date}</td>
                  <td className="px-3 py-2">{row.chequeNumber}</td>
                  <td className="px-3 py-2">{row.supplierName}</td>
                  <td className="px-3 py-2">{row.receiptNumber}</td>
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
        description={selected ? `${selected.supplierName} · ${selected.receiptNumber}` : undefined}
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
                <dd>{selected.date}</dd>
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
                  <Input className="mt-1 w-44" type="date" value={eventDate} onChange={(event) => setEventDate(event.target.value)} />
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
                {selected.status === 'CLEARED' && selected.clearedOn ? `Cashed on ${selected.clearedOn}.` : null}
                {selected.status === 'BOUNCED' && selected.bouncedOn ? `Bounced on ${selected.bouncedOn}.` : null}
                {selected.status === 'VOID' ? 'This cheque was voided.' : null}
              </p>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
