'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';

import BalanceAmount from '@/components/accounting/BalanceAmount';
import { Card, CardContent } from '@/components/ui/shadcn/card';

type Row = {
  accountId: string;
  name: string;
  balanceFils: number;
};

const REPORTS = {
  supplier: {
    url: '/api/accounting/reports/supplier-balances',
    title: 'Supplier balances',
    text: 'Full ledger balance, manual journal entries included, the same figure as Balance on the chart. A minus (-) means the amount is still owed to the supplier. Without a minus it is money paid ahead.',
    column: 'Supplier',
    empty: 'No supplier ledgers yet. A ledger opens when that supplier is billed.',
    failed: 'Could not load supplier balances',
  },
  customer: {
    url: '/api/accounting/reports/customer-balances',
    title: 'Customer balances',
    text: 'Full ledger balance, manual journal entries included, the same figure as Balance on the chart. Without a minus it is what the customer still owes. A minus (-) means the customer paid ahead.',
    column: 'Customer',
    empty: 'No customer ledgers yet. A ledger opens when that customer is invoiced.',
    failed: 'Could not load customer balances',
  },
} as const;

function BalanceCard({ kind }: { kind: keyof typeof REPORTS }) {
  const report = REPORTS[kind];
  const [rows, setRows] = useState<Row[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch(report.url, { cache: 'no-store' });
          const json = await res.json().catch(() => ({}));
          if (!res.ok) {
            toast.error(json.error ?? report.failed);
            return;
          }
          const data = (json.data ?? []) as Array<{ accountId: string; supplierName?: string; customerName?: string; balanceFils: number }>;
          setRows(data.map((row) => ({
            accountId: row.accountId,
            name: row.supplierName ?? row.customerName ?? '',
            balanceFils: row.balanceFils,
          })));
        } catch {
          toast.error(report.failed);
        } finally {
          setReady(true);
        }
      })();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [report]);

  return (
    <Card>
      <CardContent className="overflow-auto p-0">
        <div className="border-b border-border px-3 py-3">
          <h2 className="font-medium">{report.title}</h2>
          <p className="text-sm text-muted-foreground">{report.text}</p>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th className="px-3 py-2 font-medium">{report.column}</th>
              <th className="px-3 py-2 text-right font-medium">Balance</th>
            </tr>
          </thead>
          <tbody>
            {!ready ? (
              <tr><td className="px-3 py-4 text-muted-foreground" colSpan={2}>Loading…</td></tr>
            ) : rows.length === 0 ? (
              <tr><td className="px-3 py-4 text-muted-foreground" colSpan={2}>{report.empty}</td></tr>
            ) : rows.map((row) => (
              <tr key={row.accountId} className="border-b border-border/70">
                <td className="px-3 py-2">
                  <Link className="text-primary underline-offset-2 hover:underline" href={`/accounting/chart?id=${row.accountId}`}>
                    {row.name}
                  </Link>
                </td>
                <td className="px-3 py-2 text-right tabular-nums"><BalanceAmount fils={row.balanceFils} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

export default function AccountingReportsPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Reports</h1>
        <p className="text-sm text-muted-foreground">Account reports. Stock and job reports stay in the main Reports menu.</p>
      </div>
      <BalanceCard kind="supplier" />
      <BalanceCard kind="customer" />
    </div>
  );
}
