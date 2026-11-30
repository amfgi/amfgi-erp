'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import Modal from '@/components/ui/Modal';
import { Button, buttonVariants } from '@/components/ui/shadcn/button';
import { formatMoney } from '@/lib/accounting/rules';
import { decimalToFils } from '@/lib/sales/invoicePosting';

type InvoiceLine = {
  id: string;
  item: string;
  description: string | null;
  unitPrice: number;
  quantity: number;
  sourceQuantity: number;
  lineTotal: number;
};

type InvoiceDetail = {
  id: string;
  invoiceNumber: string;
  status: 'DRAFT' | 'ISSUED' | 'VOID';
  invoiceDate: string;
  subtotal: number;
  vatAmount: number;
  salesQueryId: string;
  customer: { name: string };
  salesQuery: { poNumber: string | null };
  lines: InvoiceLine[];
  journalEntry: { entryNumber: number } | null;
  voidJournalEntry: { entryNumber: number } | null;
};

const STATUS_LABEL = { DRAFT: 'Draft', ISSUED: 'Issued', VOID: 'Void' };

function money(value: number): string {
  return formatMoney(decimalToFils(value));
}

async function readBody(response: Response) {
  const body = await response.json();
  if (!response.ok || !body.success) throw new Error(body.error ?? 'Request failed');
  return body.data as InvoiceDetail;
}

export default function InvoiceDetailPage({ invoiceId }: { invoiceId: string }) {
  const router = useRouter();
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/sales/invoices/${invoiceId}`)
      .then((response) => readBody(response))
      .then((data) => {
        if (cancelled) return;
        setInvoice(data);
        setQuantities(Object.fromEntries(data.lines.map((line) => [line.id, String(line.quantity)])));
      })
      .catch((loadError: unknown) => {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : 'Could not load the invoice');
      });
    return () => {
      cancelled = true;
    };
  }, [invoiceId]);

  function apply(next: InvoiceDetail) {
    setInvoice(next);
    setQuantities(Object.fromEntries(next.lines.map((line) => [line.id, String(line.quantity)])));
    setError('');
  }

  async function saveDraft() {
    if (!invoice || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/sales/invoices/${invoice.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: invoice.lines.map((line) => ({ id: line.id, quantity: Number(quantities[line.id]) })),
        }),
      });
      apply(await readBody(response));
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save the invoice');
    } finally {
      setBusy(false);
    }
  }

  async function post(path: string) {
    if (!invoice || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(path, { method: 'POST' });
      apply(await readBody(response));
    } catch (postError) {
      setError(postError instanceof Error ? postError.message : 'Could not update the invoice');
    } finally {
      setBusy(false);
    }
  }

  async function removeDraft() {
    if (!invoice || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/sales/invoices/${invoice.id}`, { method: 'DELETE' });
      const body = await response.json();
      if (!response.ok || !body.success) throw new Error(body.error ?? 'Could not delete the invoice');
      router.push('/sales/invoices');
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Could not delete the invoice');
      setBusy(false);
    }
  }

  if (!invoice) {
    return (
      <div className="mx-auto w-full max-w-5xl p-6">
        <p className="text-sm text-muted-foreground">{error || 'Loading invoice…'}</p>
      </div>
    );
  }

  const draft = invoice.status === 'DRAFT';
  const total = invoice.subtotal + invoice.vatAmount;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Sales</p>
          <h1 className="text-2xl font-semibold text-foreground">{invoice.invoiceNumber}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {STATUS_LABEL[invoice.status]} · {invoice.customer.name}
            {invoice.salesQuery.poNumber ? ` · ${invoice.salesQuery.poNumber}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/sales/purchase-orders/form?id=${invoice.salesQueryId}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            Purchase order
          </Link>
          <Link href="/sales/invoices" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            All invoices
          </Link>
        </div>
      </div>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      <div className="overflow-hidden rounded-lg border border-border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-semibold">Item</th>
              <th className="px-4 py-3 font-semibold">Quantity</th>
              <th className="px-4 py-3 font-semibold">Price</th>
              <th className="px-4 py-3 font-semibold">Amount</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line) => (
              <tr key={line.id} className="border-t border-border">
                <td className="px-4 py-3">
                  <div className="font-medium">{line.item}</div>
                  {line.description ? <div className="text-xs text-muted-foreground">{line.description}</div> : null}
                </td>
                <td className="px-4 py-3">
                  {draft ? (
                    <input
                      type="number"
                      min={0}
                      max={line.sourceQuantity}
                      step="0.001"
                      value={quantities[line.id] ?? ''}
                      onChange={(event) => setQuantities((current) => ({ ...current, [line.id]: event.target.value }))}
                      className="w-28 rounded-md border border-border bg-background px-3 py-2"
                    />
                  ) : (
                    line.quantity
                  )}
                </td>
                <td className="px-4 py-3">{money(line.unitPrice)}</td>
                <td className="px-4 py-3">{money(line.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="ml-auto w-full max-w-xs text-sm">
        <div className="flex justify-between py-1"><span>Subtotal</span><span>{money(invoice.subtotal)}</span></div>
        <div className="flex justify-between py-1"><span>VAT</span><span>{money(invoice.vatAmount)}</span></div>
        <div className="flex justify-between border-t border-border py-2 font-semibold"><span>Total</span><span>{money(total)}</span></div>
      </div>

      {invoice.journalEntry ? (
        <p className="text-sm text-muted-foreground">
          Journal {invoice.journalEntry.entryNumber}
          {invoice.voidJournalEntry ? ` · Reversal ${invoice.voidJournalEntry.entryNumber}` : ''}
        </p>
      ) : null}

      {draft ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void saveDraft()}>Save draft</Button>
          <Button type="button" size="sm" disabled={busy} onClick={() => void post(`/api/sales/invoices/${invoice.id}/issue`)}>Issue</Button>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void removeDraft()}>Delete draft</Button>
        </div>
      ) : null}
      {invoice.status === 'ISSUED' ? (
        <div>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setVoidOpen(true)}>
            Void
          </Button>
        </div>
      ) : null}

      <Modal
        isOpen={voidOpen}
        onClose={() => {
          if (!busy) setVoidOpen(false);
        }}
        title="Void this invoice?"
        size="sm"
        actions={(
          <>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setVoidOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => {
                setVoidOpen(false);
                void post(`/api/sales/invoices/${invoice.id}/void`);
              }}
            >
              Void
            </Button>
          </>
        )}
      >
        <p className="text-sm text-foreground">
          The original journal stays, and a reversal is saved. This invoice cannot be issued again.
        </p>
      </Modal>
    </div>
  );
}
