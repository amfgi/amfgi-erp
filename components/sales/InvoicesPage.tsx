'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';

import InvoiceDocumentModal, { type SalesInvoiceView } from '@/components/sales/InvoiceDocumentModal';
import { Button } from '@/components/ui/shadcn/button';
import { Card, CardContent } from '@/components/ui/shadcn/card';
import { Input } from '@/components/ui/shadcn/input';
import { formatMoney } from '@/lib/accounting/rules';
import { decimalToFils, type InvoiceListScope } from '@/lib/sales/invoicePosting';
import { salesAccess } from '@/lib/sales/access';

function money(value: number): string {
  return formatMoney(decimalToFils(value));
}

const COPY = {
  proforma: {
    title: 'Proformas',
    description: 'Pro formas are not recorded in the accounts until they are converted.',
    button: 'New proforma',
    loading: 'Loading proformas…',
    column: 'Proforma',
    search: 'Proforma, customer, or date',
    emptyAll: 'No proformas.',
  },
  invoice: {
    title: 'Invoices',
    description: 'Issued invoices. Only these are recorded in the accounts.',
    button: 'New invoice',
    loading: 'Loading invoices…',
    column: 'Invoice',
    search: 'Invoice, customer, or date',
    emptyUnpaid: 'No unpaid invoices.',
    emptyPaid: 'No paid invoices.',
    emptyAll: 'No invoices.',
  },
} as const;

export default function InvoicesPage({ scope }: { scope: InvoiceListScope }) {
  const { data: session } = useSession();
  const access = salesAccess({
    isSuperAdmin: session?.user?.isSuperAdmin,
    permissions: session?.user?.permissions,
  });
  const copy = COPY[scope];
  const showStatusFilter = scope === 'invoice';
  const [rows, setRows] = useState<SalesInvoiceView[] | null>(null);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState<string | 'new' | null>(null);
  const [listQuery, setListQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'unpaid' | 'paid' | 'all'>('unpaid');

  const load = useCallback(() => {
    let cancelled = false;
    fetch(`/api/sales/invoices?scope=${scope}`)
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
  }, [scope]);

  useEffect(() => load(), [load]);

  const visibleRows = useMemo(() => {
    if (!rows) return [];
    const needle = listQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (showStatusFilter) {
        const collectible = row.status !== 'VOID';
        const paid = collectible && row.status !== 'DRAFT' && row.openFils <= 0;
        const unpaid = collectible && (row.status === 'DRAFT' || row.openFils > 0);
        if (statusFilter === 'unpaid' && !unpaid) return false;
        if (statusFilter === 'paid' && !paid) return false;
      }
      if (!needle) return true;
      return `${row.invoiceNumber} ${row.customer.name} ${row.invoiceDate}`.toLowerCase().includes(needle);
    });
  }, [listQuery, rows, showStatusFilter, statusFilter]);

  const emptyLabel = scope === 'invoice'
    ? statusFilter === 'paid'
      ? COPY.invoice.emptyPaid
      : statusFilter === 'all'
        ? COPY.invoice.emptyAll
        : COPY.invoice.emptyUnpaid
    : COPY.proforma.emptyAll;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-foreground">{copy.title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{copy.description}</p>
        </div>
        {access.purchaseOrdersManage ? (
          <Button type="button" onClick={() => setEditor('new')}>{copy.button}</Button>
        ) : null}
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <Card>
        <CardContent className="p-0">
          <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
            {showStatusFilter ? (
              <label className="block text-sm text-muted-foreground">Status
                <select
                  className="mt-1 flex h-9 w-36 rounded-md border border-border bg-background px-3 text-sm text-foreground"
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value === 'paid' ? 'paid' : event.target.value === 'all' ? 'all' : 'unpaid')}
                >
                  <option value="unpaid">Unpaid</option>
                  <option value="paid">Paid</option>
                  <option value="all">All</option>
                </select>
              </label>
            ) : null}
            <label className="block text-sm text-muted-foreground">Search
              <Input
                className="mt-1 w-64 max-w-full"
                value={listQuery}
                placeholder={copy.search}
                onChange={(event) => setListQuery(event.target.value)}
              />
            </label>
          </div>
          <div className="overflow-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="px-3 py-2 font-medium">{copy.column}</th>
                  <th className="px-3 py-2 font-medium">Customer</th>
                  <th className="px-3 py-2 text-right font-medium">Open</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {rows == null && !error ? (
                  <tr>
                    <td className="px-3 py-4 text-muted-foreground" colSpan={5}>{copy.loading}</td>
                  </tr>
                ) : error && rows == null ? null : visibleRows.length === 0 ? (
                  <tr>
                    <td className="px-3 py-4 text-muted-foreground" colSpan={5}>{emptyLabel}</td>
                  </tr>
                ) : visibleRows.map((row) => (
                  <tr
                    key={row.id}
                    className="cursor-pointer border-b border-border/70 hover:bg-muted/40"
                    onClick={() => setEditor(row.id)}
                  >
                    <td className="px-3 py-2">
                      <div className="font-medium text-foreground">{row.invoiceNumber}</div>
                      <div className="text-xs text-muted-foreground">{row.invoiceDate.slice(0, 10)}</div>
                    </td>
                    <td className="px-3 py-2">{row.customer.name}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.status === 'VOID' ? '' : formatMoney(row.openFils)}</td>
                    <td className="px-3 py-2">{row.listStatus}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(row.subtotal + row.vatAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
      {editor ? (
        <InvoiceDocumentModal
          invoiceId={editor}
          createMode={scope === 'invoice' ? 'invoice' : 'proforma'}
          canManage={access.purchaseOrdersManage}
          onClose={() => setEditor(null)}
          onChanged={() => load()}
        />
      ) : null}
    </div>
  );
}
