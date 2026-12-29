'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Eye, Layers } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';

import BatchPaymentModal from '@/components/accounting/BatchPaymentModal';
import type { SalesInvoiceView } from '@/components/sales/InvoiceDocumentModal';
import { Button } from '@/components/ui/shadcn/button';
import { Card, CardContent } from '@/components/ui/shadcn/card';
import { Input } from '@/components/ui/shadcn/input';
import { openOnDoubleClick, RowActionsCell, RowActionsHead } from '@/components/ui/RowActions';
import { ListTable } from '@/components/ui/ListTable';
import { formatMoney } from '@/lib/accounting/rules';
import { decimalToFils, type InvoiceListScope } from '@/lib/sales/invoicePosting';
import { salesAccess } from '@/lib/sales/access';

function money(value: number): string {
  return formatMoney(decimalToFils(value));
}

const COPY = {
  proforma: {
    title: 'Proformas',
    description: 'Pro formas are never recorded in the accounts. Convert one to make an invoice draft.',
    button: 'New proforma',
    loading: 'Loading proformas…',
    column: 'Proforma',
    search: 'Proforma, customer, or date',
    emptyAll: 'No proformas.',
  },
  invoice: {
    title: 'Invoices',
    description: 'Drafts can be changed. Posting an invoice records it in the accounts. After that it can be corrected until it has a payment.',
    button: 'New invoice',
    loading: 'Loading invoices…',
    column: 'Invoice',
    search: 'Invoice, customer, or date',
    emptyUnpaid: 'No unpaid invoices.',
    emptyPaid: 'No paid invoices.',
    emptyDraft: 'No invoice drafts.',
    emptyAll: 'No invoices.',
  },
} as const;

export default function InvoicesPage({ scope }: { scope: InvoiceListScope }) {
  const { data: session } = useSession();
  const router = useRouter();
  const access = salesAccess({
    isSuperAdmin: session?.user?.isSuperAdmin,
    permissions: session?.user?.permissions,
  });
  const copy = COPY[scope];
  const showStatusFilter = scope === 'invoice';
  const [rows, setRows] = useState<SalesInvoiceView[] | null>(null);
  const [error, setError] = useState('');
  const [listQuery, setListQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'unpaid' | 'paid' | 'draft' | 'all'>('unpaid');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchOpen, setBatchOpen] = useState(false);
  const canReceive = showStatusFilter && access.purchaseOrdersManage;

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

  useEffect(() => {
    setSelectedIds([]);
    setBatchOpen(false);
  }, [listQuery, statusFilter]);

  const visibleRows = useMemo(() => {
    if (!rows) return [];
    const needle = listQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (showStatusFilter) {
        // A draft is not in the accounts yet, so it is neither paid nor unpaid; it has its own filter.
        const posted = row.status === 'ISSUED';
        const paid = posted && row.openFils <= 0;
        const unpaid = posted && row.openFils > 0;
        if (statusFilter === 'unpaid' && !unpaid) return false;
        if (statusFilter === 'paid' && !paid) return false;
        if (statusFilter === 'draft' && row.status !== 'DRAFT') return false;
      }
      if (!needle) return true;
      return `${row.invoiceNumber} ${row.customer.name} ${row.invoiceDate}`.toLowerCase().includes(needle);
    });
  }, [listQuery, rows, showStatusFilter, statusFilter]);

  const picked = useMemo(
    () => (rows ?? []).filter((row) => selectedIds.includes(row.id)),
    [rows, selectedIds],
  );
  const oneCustomer = picked.length >= 2 && new Set(picked.map((row) => row.customer.id)).size === 1;
  const mixedCustomers = picked.length >= 2 && !oneCustomer;
  const columns = canReceive ? 7 : 6;

  /** Proformas and invoices both open on their A4 sheet. */
  function openEditor(target: string | 'new') {
    const base = scope === 'proforma' ? '/sales/proformas/form' : '/sales/invoices/form';
    router.push(target === 'new' ? base : `${base}?id=${encodeURIComponent(target)}`);
  }

  function canTick(row: SalesInvoiceView) {
    return canReceive && (row.listStatus === 'Unpaid' || row.listStatus === 'Part paid');
  }

  const emptyLabel = scope === 'invoice'
    ? statusFilter === 'paid'
      ? COPY.invoice.emptyPaid
      : statusFilter === 'draft'
        ? COPY.invoice.emptyDraft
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
          <Button type="button" onClick={() => openEditor('new')}>{copy.button}</Button>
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
                  onChange={(event) => {
                    const next = event.target.value;
                    setStatusFilter(next === 'paid' || next === 'draft' || next === 'all' ? next : 'unpaid');
                  }}
                >
                  <option value="unpaid">Unpaid</option>
                  <option value="paid">Paid</option>
                  <option value="draft">Draft</option>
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
            {oneCustomer || mixedCustomers ? (
              <div className="ml-auto flex h-9 items-center">
                {oneCustomer ? (
                  <Button
                    type="button"
                    className="h-9 gap-2 rounded-lg px-3.5 shadow-[0_1px_0_rgba(255,255,255,0.12)_inset,0_8px_18px_rgba(0,0,0,0.28)]"
                    onClick={() => setBatchOpen(true)}
                  >
                    <Layers className="size-4" />
                    Open Invoices
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary-foreground/15 px-1.5 text-xs font-semibold tabular-nums">
                      {picked.length}
                    </span>
                  </Button>
                ) : (
                  <p className="text-sm text-muted-foreground">Select invoices for one customer.</p>
                )}
              </div>
            ) : null}
          </div>
          <ListTable>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  {canReceive ? <th data-list-aside="" className="w-10 px-3 py-2" /> : null}
                  <th className="px-3 py-2 font-medium">{copy.column}</th>
                  <th className="px-3 py-2 font-medium">Customer</th>
                  <th className="px-3 py-2 text-right font-medium">Open</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">Total</th>
                  <RowActionsHead />
                </tr>
              </thead>
              <tbody>
                {rows == null && !error ? (
                  <tr>
                    <td className="px-3 py-4 text-muted-foreground" colSpan={columns}>{copy.loading}</td>
                  </tr>
                ) : error && rows == null ? null : visibleRows.length === 0 ? (
                  <tr>
                    <td className="px-3 py-4 text-muted-foreground" colSpan={columns}>{emptyLabel}</td>
                  </tr>
                ) : visibleRows.map((row) => (
                  <tr
                    key={row.id}
                    className="cursor-pointer border-b border-border/70 hover:bg-muted/40"
                    {...openOnDoubleClick(() => openEditor(row.id))}
                  >
                    {canReceive ? (
                      <td className="px-3 py-2">
                        {canTick(row) ? (
                          <input
                            type="checkbox"
                            aria-label={`Select ${row.invoiceNumber}`}
                            checked={selectedIds.includes(row.id)}
                            onChange={(event) => {
                              setSelectedIds((current) => (
                                event.target.checked
                                  ? [...current, row.id]
                                  : current.filter((id) => id !== row.id)
                              ));
                            }}
                          />
                        ) : null}
                      </td>
                    ) : null}
                    <td className="px-3 py-2">
                      <div className="font-medium text-foreground">{row.invoiceNumber}</div>
                      <div className="text-xs text-muted-foreground">{row.invoiceDate.slice(0, 10)}</div>
                    </td>
                    <td className="px-3 py-2">{row.customer.name}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {row.status === 'ISSUED' ? formatMoney(row.openFils) : ''}
                      {row.listStatus === 'Part paid' ? (
                        <div className="text-xs text-muted-foreground">{`Paid ${formatMoney(row.paidFils)}`}</div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2">
                      {row.listStatus === 'Invoiced' || row.listStatus === 'Draft' || row.listStatus === 'Part paid' ? (
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold text-white ${row.listStatus === 'Invoiced' ? 'bg-emerald-600' : row.listStatus === 'Part paid' ? 'whitespace-nowrap bg-sky-600' : 'bg-amber-500'}`}>
                          {row.listStatus}
                        </span>
                      ) : row.listStatus}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {money(row.subtotal + row.vatAmount)}
                      {row.foreignTotal ? <div className="text-xs text-muted-foreground">{row.foreignTotal}</div> : null}
                    </td>
                    <RowActionsCell actions={[{ label: 'View', icon: Eye, onClick: () => openEditor(row.id) }]} />
                  </tr>
                ))}
              </tbody>
            </table>
          </ListTable>
        </CardContent>
      </Card>
      {batchOpen && oneCustomer ? (
        <BatchPaymentModal
          kind="invoices"
          partyName={picked[0].customer.name}
          rows={picked.map((row) => ({
            id: row.id,
            primary: row.invoiceNumber,
            secondary: row.invoiceDate.slice(0, 10),
            openFils: row.openFils,
            documentDate: row.invoiceDate.slice(0, 10),
          }))}
          onClose={() => setBatchOpen(false)}
          onSaved={() => {
            setBatchOpen(false);
            setSelectedIds([]);
            load();
          }}
        />
      ) : null}
    </div>
  );
}
