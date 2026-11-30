'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

import { formatMoney } from '@/lib/accounting/rules';
import { decimalToFils } from '@/lib/sales/invoicePosting';

type InvoiceRow = {
  id: string;
  invoiceNumber: string;
  status: 'DRAFT' | 'ISSUED' | 'VOID';
  invoiceDate: string;
  subtotal: number;
  vatAmount: number;
  customer: { name: string };
  salesQuery: { poNumber: string | null };
};

const STATUS_LABEL = { DRAFT: 'Draft', ISSUED: 'Issued', VOID: 'Void' };

function money(value: number): string {
  return formatMoney(decimalToFils(value));
}

export default function InvoicesPage() {
  const [rows, setRows] = useState<InvoiceRow[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetch('/api/sales/invoices')
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok || !body.success) throw new Error(body.error ?? 'Could not load invoices');
        if (!cancelled) setRows(body.data);
      })
      .catch((loadError: unknown) => {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : 'Could not load invoices');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Sales</p>
        <h1 className="text-2xl font-semibold text-foreground">Invoices</h1>
        <p className="mt-1 text-sm text-muted-foreground">Customer invoices created from purchase orders.</p>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {rows == null && !error ? <p className="text-sm text-muted-foreground">Loading invoices…</p> : null}
      {rows?.length === 0 ? <p className="text-sm text-muted-foreground">No invoices yet. Open a purchase order and choose Invoice.</p> : null}
      {rows && rows.length > 0 ? (
        <div className="overflow-hidden rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-semibold">Invoice</th>
                <th className="px-4 py-3 font-semibold">Customer</th>
                <th className="px-4 py-3 font-semibold">Purchase order</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-border">
                  <td className="px-4 py-3">
                    <Link href={`/sales/invoices/${row.id}`} className="font-medium text-foreground underline-offset-2 hover:underline">
                      {row.invoiceNumber}
                    </Link>
                    <div className="text-xs text-muted-foreground">{row.invoiceDate.slice(0, 10)}</div>
                  </td>
                  <td className="px-4 py-3">{row.customer.name}</td>
                  <td className="px-4 py-3">{row.salesQuery.poNumber || '—'}</td>
                  <td className="px-4 py-3">{STATUS_LABEL[row.status]}</td>
                  <td className="px-4 py-3">{money(row.subtotal + row.vatAmount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
