'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';

import BalanceAmount from '@/components/accounting/BalanceAmount';
import { DateField } from '@/components/ui/DateField';
import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { Card, CardContent } from '@/components/ui/shadcn/card';
import type { InventoryAccountRow, InventoryCheck } from '@/lib/accounting/inventoryLedger';
import { formatMoney } from '@/lib/accounting/rules';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { formatDate } from '@/lib/utils/formatters';

type MaterialNote = InventoryCheck['unpricedMaterials'][number];

export default function InventoryCheckPage() {
  const [check, setCheck] = useState<InventoryCheck | null>(null);
  const [ready, setReady] = useState(false);
  const [openingDate, setOpeningDate] = useState('');
  const [posting, setPosting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (): Promise<InventoryCheck | null> => {
    const res = await fetch('/api/accounting/inventory', { cache: 'no-store' }).catch(() => null);
    const json = await res?.json().catch(() => ({}));
    if (!res?.ok) {
      toast.error(json?.error ?? 'Could not load the stock check');
      return null;
    }
    return json.data ?? null;
  }, []);

  useEffect(() => {
    let cancelled = false;
    void load().then((next) => {
      if (cancelled) return;
      setCheck(next);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function save(method: 'POST' | 'DELETE', body: unknown, done: string): Promise<boolean> {
    setSaving(true);
    try {
      const res = await fetch('/api/accounting/inventory/opening', {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
      }).catch(() => null);
      const json = await res?.json().catch(() => ({}));
      if (!res?.ok) {
        toast.error(json?.error ?? 'Could not save');
        return false;
      }
      toast.success(done);
      const next = await load();
      if (next) setCheck(next);
      return true;
    } finally {
      setSaving(false);
    }
  }

  function startOpening() {
    setOpeningDate(`${dubaiTodayYmd().slice(0, 7)}-01`);
    setPosting(true);
  }

  async function postOpening() {
    if (saving) return;
    if (!openingDate) {
      toast.error('Enter the opening date.');
      return;
    }
    if (await save('POST', { date: openingDate }, 'Opening stock posted')) setPosting(false);
  }

  async function cancelOpening() {
    if (saving) return;
    if (await save('DELETE', null, 'Opening stock cancelled')) setCancelling(false);
  }

  const toPost = (check?.accounts ?? []).filter((row) => row.differenceFils !== 0);
  const outOfLine = toPost.some((row) => !row.roundingOnly);
  const toPostTotal = toPost.reduce((sum, row) => sum + row.differenceFils, 0);

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Inventory check</h1>
        <p className="text-sm text-muted-foreground">What the stock on hand is worth, next to the ledger balance of each inventory account. Difference is stock value less ledger balance, so a minus (-) means the ledger is higher than the stock.</p>
      </div>

      <Card>
        <CardContent className="overflow-auto p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="px-3 py-2 font-medium">Account</th>
                <th className="px-3 py-2 text-right font-medium">Materials</th>
                <th className="px-3 py-2 text-right font-medium">Stock value</th>
                <th className="px-3 py-2 text-right font-medium">Ledger balance</th>
                <th className="px-3 py-2 text-right font-medium">Difference</th>
              </tr>
            </thead>
            <tbody>
              {!ready ? (
                <tr><td className="px-3 py-4 text-muted-foreground" colSpan={5}>Loading…</td></tr>
              ) : !check ? (
                <tr><td className="px-3 py-4 text-muted-foreground" colSpan={5}>The stock check could not be loaded.</td></tr>
              ) : (
                <>
                  {check.accounts.map((row) => <AccountRow key={row.accountId} row={row} />)}
                  <tr className="border-t border-border font-medium">
                    <td className="px-3 py-2" colSpan={2}>Total</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatMoney(check.stockFils)}</td>
                    <td className="px-3 py-2 text-right tabular-nums"><BalanceAmount fils={check.ledgerFils} /></td>
                    <Difference fils={check.differenceFils} quiet={!outOfLine} />
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {check ? (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
            {check.opening ? (
              <>
                <div>
                  <p className="font-medium text-foreground">Opening stock is posted</p>
                  <p className="text-muted-foreground">
                    {`${formatMoney(check.opening.amountFils)} on ${formatDate(check.opening.entryDate)}, journal entry ${check.opening.entryNumber}.`}
                    {outOfLine
                      ? ' To bring the ledger back in line, cancel it and post it again.'
                      : toPost.length > 0 ? ' The small difference is only rounding.' : ''}
                  </p>
                </div>
                <Button type="button" size="sm" variant="outline" onClick={() => setCancelling(true)}>Cancel opening stock</Button>
              </>
            ) : (
              <>
                <div>
                  <p className="font-medium text-foreground">Opening stock is not posted</p>
                  <p className="text-muted-foreground">
                    {toPost.length > 0
                      ? 'Post it once to bring the ledger to the stock value. The other side goes to Opening Balance Equity.'
                      : 'The ledger already matches the stock, so there is nothing to post.'}
                  </p>
                </div>
                {toPost.length > 0 ? <Button type="button" size="sm" onClick={startOpening}>Post opening stock</Button> : null}
              </>
            )}
          </CardContent>
        </Card>
      ) : null}

      {check ? (
        <div className="grid gap-3 lg:grid-cols-2">
          <MaterialNotes title="Stock without a price" text="These have stock on hand but are worth nothing in the ledger." rows={check.unpricedMaterials} />
          <MaterialNotes title="Stock below zero" text="More was issued than received, so the value is a minus." rows={check.negativeMaterials} />
        </div>
      ) : null}

      <Modal
        isOpen={posting}
        onClose={() => { if (!saving) setPosting(false); }}
        title="Post opening stock"
        size="md"
        actions={(
          <>
            <Button type="button" variant="outline" disabled={saving} onClick={() => setPosting(false)}>Close</Button>
            <Button type="button" disabled={saving} onClick={() => void postOpening()}>{saving ? 'Posting…' : 'Post'}</Button>
          </>
        )}
      >
        <div className="space-y-3 text-sm">
          <label className="block text-muted-foreground">
            Opening date
            <DateField className="mt-1 w-44" max={dubaiTodayYmd()} value={openingDate} onChange={(event) => setOpeningDate(event.target.value)} />
          </label>
          <table className="w-full">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="py-1.5 font-medium">Account</th>
                <th className="py-1.5 text-right font-medium">Debit</th>
                <th className="py-1.5 text-right font-medium">Credit</th>
              </tr>
            </thead>
            <tbody>
              {toPost.map((row) => <PreviewRow key={row.accountId} name={row.name} fils={row.differenceFils} />)}
              {toPostTotal !== 0 ? <PreviewRow name="Opening Balance Equity" fils={-toPostTotal} /> : null}
            </tbody>
          </table>
          <p className="text-muted-foreground">Purchases and dispatches already in the ledger are counted, so only the missing part is posted.</p>
        </div>
      </Modal>

      <Modal
        isOpen={cancelling}
        onClose={() => { if (!saving) setCancelling(false); }}
        title="Cancel opening stock?"
        size="sm"
        actions={(
          <>
            <Button type="button" variant="outline" disabled={saving} onClick={() => setCancelling(false)}>Keep it</Button>
            <Button type="button" variant="destructive" disabled={saving} onClick={() => void cancelOpening()}>Cancel opening stock</Button>
          </>
        )}
      >
        <p className="text-sm text-foreground">The entry is reversed on its own date. You can post opening stock again after that.</p>
      </Modal>
    </div>
  );
}

/** What brings the ledger to the stock value: a minus is posted as a credit. A difference that is only rounding is not marked as a problem. */
function Difference({ fils, quiet }: { fils: number; quiet: boolean }) {
  return (
    <td className={`px-3 py-2 text-right tabular-nums ${quiet ? 'text-muted-foreground' : 'text-destructive'}`}>
      <BalanceAmount fils={fils} />
    </td>
  );
}

function AccountRow({ row }: { row: InventoryAccountRow }) {
  return (
    <tr className="border-b border-border/70">
      <td className="px-3 py-2">{row.name}</td>
      <td className="px-3 py-2 text-right tabular-nums">{row.materialCount}</td>
      <td className="px-3 py-2 text-right tabular-nums">{formatMoney(row.stockFils)}</td>
      <td className="px-3 py-2 text-right tabular-nums"><BalanceAmount fils={row.ledgerFils} /></td>
      <Difference fils={row.differenceFils} quiet={row.differenceFils === 0 || row.roundingOnly} />
    </tr>
  );
}

function PreviewRow({ name, fils }: { name: string; fils: number }) {
  return (
    <tr className="border-b border-border/70">
      <td className="py-1.5">{name}</td>
      <td className="py-1.5 text-right tabular-nums">{fils > 0 ? formatMoney(fils) : ''}</td>
      <td className="py-1.5 text-right tabular-nums">{fils < 0 ? formatMoney(-fils) : ''}</td>
    </tr>
  );
}

function MaterialNotes({ title, text, rows }: { title: string; text: string; rows: MaterialNote[] }) {
  if (rows.length === 0) return null;
  return (
    <Card>
      <CardContent className="p-3 text-sm">
        <p className="font-medium text-foreground">{`${title} (${rows.length})`}</p>
        <p className="text-muted-foreground">{text}</p>
        <ul className="mt-2 max-h-60 space-y-1 overflow-auto">
          {rows.map((row) => (
            <li key={row.id} className="flex justify-between gap-3">
              <Link className="truncate text-primary hover:underline" href={`/stock/materials/${row.id}`}>{row.name}</Link>
              <span className="shrink-0 tabular-nums">{`${row.currentStock} ${row.unit}`}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
