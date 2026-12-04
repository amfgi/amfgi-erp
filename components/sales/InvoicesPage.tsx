'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';

import InvoiceDocumentModal, { type SalesInvoiceView } from '@/components/sales/InvoiceDocumentModal';
import { Button } from '@/components/ui/shadcn/button';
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
    empty: 'No proformas yet.',
    column: 'Proforma',
  },
  invoice: {
    title: 'Invoices',
    description: 'Issued invoices. Only these are recorded in the accounts.',
    button: 'New invoice',
    loading: 'Loading invoices…',
    empty: 'No invoices yet.',
    column: 'Invoice',
  },
} as const;

export default function InvoicesPage({ scope }: { scope: InvoiceListScope }) {
  const { data: session } = useSession();
  const access = salesAccess({
    isSuperAdmin: session?.user?.isSuperAdmin,
    permissions: session?.user?.permissions,
  });
  const [rows, setRows] = useState<SalesInvoiceView[] | null>(null);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState<string | 'new' | null>(null);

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

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Sales</p>
          <h1 className="text-2xl font-semibold text-foreground">{COPY[scope].title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{COPY[scope].description}</p>
        </div>
        {access.purchaseOrdersManage ? (
          <Button type="button" onClick={() => setEditor('new')}>{COPY[scope].button}</Button>
        ) : null}
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {rows == null && !error ? <p className="text-sm text-muted-foreground">{COPY[scope].loading}</p> : null}
      {rows?.length === 0 ? <p className="text-sm text-muted-foreground">{COPY[scope].empty}</p> : null}
      {rows && rows.length > 0 ? (
        <div className="overflow-hidden rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-semibold">{COPY[scope].column}</th>
                <th className="px-4 py-3 font-semibold">Customer</th>
                <th className="px-4 py-3 font-semibold">Purchase order</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className="cursor-pointer border-t border-border hover:bg-muted/30"
                  onClick={() => setEditor(row.id)}
                >
                  <td className="px-4 py-3">
                    <div className="font-medium text-foreground">{row.invoiceNumber}</div>
                    <div className="text-xs text-muted-foreground">{row.invoiceDate.slice(0, 10)}</div>
                  </td>
                  <td className="px-4 py-3">{row.customer.name}</td>
                  <td className="px-4 py-3">{row.purchaseOrderNumber ?? ''}</td>
                  <td className="px-4 py-3">{row.listStatus}</td>
                  <td className="px-4 py-3">{money(row.subtotal + row.vatAmount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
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
