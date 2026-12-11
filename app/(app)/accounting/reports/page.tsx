'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';

import { Card, CardContent } from '@/components/ui/shadcn/card';
import { formatMoney } from '@/lib/accounting/rules';

type Row = {
  accountId: string;
  supplierName: string;
  balanceFils: number;
};

export default function AccountingReportsPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch('/api/accounting/reports/supplier-balances', { cache: 'no-store' });
          const json = await res.json().catch(() => ({}));
          if (!res.ok) {
            toast.error(json.error ?? 'Could not load supplier balances');
            return;
          }
          setRows(json.data ?? []);
        } catch {
          toast.error('Could not load supplier balances');
        } finally {
          setReady(true);
        }
      })();
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Reports</h1>
        <p className="text-sm text-muted-foreground">Account reports. Stock and job reports stay in the main Reports menu.</p>
      </div>
      <Card>
        <CardContent className="overflow-auto p-0">
          <div className="border-b border-border px-3 py-3">
            <h2 className="font-medium">Supplier balances</h2>
            <p className="text-sm text-muted-foreground">Full ledger balance, the same figure as Balance on the chart. A negative balance is a credit, the amount still owed.</p>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="px-3 py-2 font-medium">Supplier</th>
                <th className="px-3 py-2 text-right font-medium">Balance</th>
              </tr>
            </thead>
            <tbody>
              {!ready ? (
                <tr><td className="px-3 py-4 text-muted-foreground" colSpan={2}>Loading…</td></tr>
              ) : rows.length === 0 ? (
                <tr><td className="px-3 py-4 text-muted-foreground" colSpan={2}>No supplier ledgers yet. A ledger opens when that supplier is billed.</td></tr>
              ) : rows.map((row) => (
                <tr key={row.accountId} className="border-b border-border/70">
                  <td className="px-3 py-2">
                    <Link className="text-primary underline-offset-2 hover:underline" href={`/accounting/chart?id=${row.accountId}`}>
                      {row.supplierName}
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatMoney(row.balanceFils)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
