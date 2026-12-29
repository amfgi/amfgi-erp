'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, ArrowLeft, ArrowRight, BookOpen, Mail, MapPin, Pencil, Phone, Trash2 } from 'lucide-react';
import Link from 'next/link';

import BalanceAmount from '@/components/accounting/BalanceAmount';
import LedgerMemo from '@/components/accounting/LedgerMemo';
import { useBreadcrumbLabel } from '@/components/layout/BreadcrumbLabel';
import SupplierDeleteModal from '@/components/suppliers/SupplierDeleteModal';
import SupplierDocuments from '@/components/suppliers/SupplierDocuments';
import SupplierHistory from '@/components/suppliers/SupplierHistory';
import { Badge } from '@/components/ui/Badge';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/shadcn/alert';
import { Button } from '@/components/ui/shadcn/button';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { ListTable } from '@/components/ui/ListTable';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { canManageAccounting } from '@/lib/accounting/access';
import type { MemoPart } from '@/lib/accounting/ledgerMemo';
import { formatMoney } from '@/lib/accounting/rules';
import { ledgerColumnTotals } from '@/lib/accounting/ledgerColumns';
import { canDeleteSuppliers, canEditSuppliers } from '@/lib/auth/supplierAccess';
import { isSupplierFolder, type SupplierFolderKey } from '@/lib/suppliers/supplierFolders';
import { localTodayYmd, parseHistoryFilter, type SupplierHistoryFilter } from '@/lib/suppliers/supplierHistoryRules';
import { readSuppliersDirectoryUrl } from '@/lib/suppliers/suppliersDirectoryUrl';
import { cn } from '@/lib/utils';
import { formatCurrency, formatDate, formatDateTime } from '@/lib/utils/formatters';
import { replaceUrlInPlace } from '@/lib/utils/inPlaceUrl';
import { readApiJson } from '@/lib/utils/readApiResponse';
import { useSession } from 'next-auth/react';

type PayableLink = {
  mode?: string;
  accountId?: string | null;
  accountName?: string | null;
  inactive?: boolean;
  sharedWith?: Array<{ name: string }>;
};

type SupplierRecord = {
  id: string;
  name: string;
  contactPerson?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
  isActive: boolean;
  source?: string;
  externalPartyId?: number | null;
  externalSyncedAt?: string | null;
  tradeLicenseNumber?: string | null;
  tradeLicenseAuthority?: string | null;
  tradeLicenseExpiry?: string | null;
  trnNumber?: string | null;
  trnExpiry?: string | null;
  payableLedger?: PayableLink | null;
  contactsJson?: Array<Record<string, unknown>>;
  createdAt?: string;
  updatedAt?: string;
};

type LedgerReport = {
  typeName: string;
  rows: Array<{ id: string; date: string; num: number | string; memo: string; memoParts: MemoPart[]; split: string; debitFils: number; creditFils: number }>;
  totalFils: number;
};

const LEDGER_RECENT_ROWS = 5;
const LEDGER_FROM = '2000-01-01';
const LEDGER_TO = '2099-12-31';

type Summary = {
  fileCount: number;
  lpoCount: number;
  receiptCount: number;
  /** Everything owed, from the ledger: unpaid bills and manual journal entries. */
  openPayable: number;
  unpaidBills: number;
  otherEntries: number;
};

const TABS = [
  { id: 'overview', label: 'Overview', hint: 'Identity, contacts, compliance' },
  { id: 'documents', label: 'Documents', hint: 'Licenses, invoices, and files' },
  { id: 'history', label: 'Supply history', hint: 'Orders, receipts, and payments' },
] as const;

type TabId = (typeof TABS)[number]['id'];
type HistoryFilter = '' | SupplierHistoryFilter;

function calendarYmd(value: string | Date | null | undefined): string | null {
  if (value == null || value === '') return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function daysUntil(value: string | Date | null | undefined): number | null {
  const ymd = calendarYmd(value);
  if (!ymd) return null;
  const today = localTodayYmd();
  const [year, month, day] = ymd.split('-').map(Number);
  const [todayYear, todayMonth, todayDay] = today.split('-').map(Number);
  const target = new Date(year, month - 1, day).getTime();
  const start = new Date(todayYear, todayMonth - 1, todayDay).getTime();
  return Math.round((target - start) / 86400000);
}

function validityLabel(days: number | null): string | null {
  if (days === null) return null;
  if (days < 0) return `Expired ${Math.abs(days)}d ago`;
  if (days === 0) return 'Expires today';
  return `${days}d left`;
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function contactsForDisplay(supplier: SupplierRecord): Array<{ name: string; email: string; phone: string; primary: boolean }> {
  const rows = Array.isArray(supplier.contactsJson) ? supplier.contactsJson : [];
  const primaryName = supplier.contactPerson?.trim().toLowerCase() || '';
  if (rows.length > 0) {
    let primaryMarked = false;
    return rows.map((row) => {
      const name = String(row.contact_name ?? '').trim();
      const primary = !primaryMarked && primaryName !== '' && name.toLowerCase() === primaryName;
      if (primary) primaryMarked = true;
      return {
        name: name || 'Unnamed contact',
        email: String(row.email ?? '').trim(),
        phone: String(row.phone ?? '').trim(),
        primary,
      };
    });
  }
  if (supplier.contactPerson?.trim() || supplier.phone?.trim() || supplier.email?.trim()) {
    return [
      {
        name: supplier.contactPerson?.trim() || 'Unnamed contact',
        email: supplier.email?.trim() || '',
        phone: supplier.phone?.trim() || '',
        primary: true,
      },
    ];
  }
  return [];
}

function ledgerSharedNames(link: PayableLink | null | undefined): string[] {
  return (link?.sharedWith ?? []).map((person) => person.name).filter(Boolean);
}

function hasLedger(link: PayableLink | null | undefined): link is PayableLink & { accountName: string } {
  return Boolean(link && link.mode !== 'none' && link.accountName);
}

function AccountLedgerCard({
  link,
  canOpen,
  report,
  reportState,
  openPayable,
}: {
  link: PayableLink | null | undefined;
  canOpen: boolean;
  report: LedgerReport | null;
  reportState: 'idle' | 'loading' | 'ready' | 'failed';
  openPayable: number | null;
}) {
  const shared = ledgerSharedNames(link);
  const chartHref = link?.accountId ? `/accounting/chart?id=${encodeURIComponent(link.accountId)}` : null;
  const ledgerFils = ledgerColumnTotals(report?.rows ?? []).netFils;
  const differs = report != null && openPayable != null && Math.round(openPayable * 100) !== report.totalFils;
  const recent = report ? report.rows.slice(-LEDGER_RECENT_ROWS).reverse() : [];

  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">Account ledger</h2>
        {hasLedger(link) && canOpen && chartHref ? (
          <Link href={chartHref} data-nav-href={chartHref} className={cn('inline-flex items-center gap-1 rounded text-xs font-medium text-foreground underline-offset-2 hover:underline', focusRing)}>
            <BookOpen className="size-3.5" />
            Open ledger
          </Link>
        ) : null}
      </div>

      {!hasLedger(link) ? (
        <p className="mt-3 text-sm text-muted-foreground">No payable ledger yet. A ledger opens when this supplier is billed.</p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="break-words text-sm font-medium">{link.accountName}</p>
                {link.inactive ? <Badge label="Inactive" variant="gray" /> : null}
                {shared.length > 0 ? <Badge label="Shared" variant="blue" /> : null}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {report?.typeName ?? 'Payable'}
                {shared.length > 0 ? ` · Also used by ${shared.join(', ')}` : ''}
              </p>
            </div>
            {canOpen ? (
              <div className="text-right">
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Ledger balance</p>
                {reportState === 'loading' && !report ? (
                  <Skeleton className="mt-1 ml-auto h-6 w-24" />
                ) : (
                  <p className="mt-0.5 text-lg font-semibold tabular-nums">{report ? <BalanceAmount fils={ledgerFils} /> : '—'}</p>
                )}
                {report && ledgerFils !== 0 ? (
                  <p className="text-xs text-muted-foreground">{ledgerFils < 0 ? 'Minus (-) means still to be paid' : 'Paid ahead'}</p>
                ) : null}
              </div>
            ) : null}
          </div>

          {canOpen && differs ? (
            <p className="mt-2 text-xs text-muted-foreground">
              {shared.length > 0
                ? 'This ledger is shared, so its balance includes other suppliers. Open payable counts only this supplier: put their name on a manual journal line to include it.'
                : 'This supplier also has entries on another payable ledger, so this balance is not the whole Open payable.'}
            </p>
          ) : null}

          {canOpen ? (
            <div className="mt-3 overflow-hidden rounded-xl border border-border">
              {reportState === 'loading' && !report ? (
                <div className="flex flex-col gap-2 p-3">
                  {Array.from({ length: 3 }).map((_, index) => (
                    <Skeleton key={index} className="h-5 w-full" />
                  ))}
                </div>
              ) : reportState === 'failed' ? (
                <p className="px-3 py-4 text-sm text-muted-foreground">Could not load ledger entries.</p>
              ) : recent.length === 0 ? (
                <p className="px-3 py-4 text-sm text-muted-foreground">No entries on this ledger yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <ListTable>
                    <table className="w-full text-left text-sm">
                      <thead className="bg-muted/50 text-[11px] uppercase tracking-wide text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 font-medium">Date</th>
                          <th data-list-title="" className="px-3 py-2 font-medium">No.</th>
                          <th className="px-3 py-2 font-medium">Memo</th>
                          <th className="px-3 py-2 text-right font-medium">Debit</th>
                          <th className="px-3 py-2 text-right font-medium">Credit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {recent.map((row) => (
                          <tr key={row.id} className="border-t border-border">
                            <td className="whitespace-nowrap px-3 py-2 text-xs">{formatDate(row.date)}</td>
                            <td className="px-3 py-2 font-mono text-xs">{row.num}</td>
                            <td className="min-w-56 px-3 py-2 text-xs text-muted-foreground">
                              {row.memo ? <LedgerMemo parts={row.memoParts} /> : row.split || '—'}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">{row.debitFils ? formatMoney(row.debitFils) : ''}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{row.creditFils ? formatMoney(row.creditFils) : ''}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </ListTable>
                  {report && report.rows.length > recent.length ? (
                    <p className="border-t border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                      Latest {recent.length} of {report.rows.length} entries. Open the ledger for the full list.
                    </p>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

function profileHref(supplierId: string, tab: TabId, folder: SupplierFolderKey, type: HistoryFilter) {
  const params = new URLSearchParams();
  if (tab !== 'overview') params.set('tab', tab);
  if (folder !== 'trade_license') params.set('folder', folder);
  if (tab === 'history' && type) params.set('type', type);
  const query = params.toString();
  return query ? `/suppliers/${supplierId}?${query}` : `/suppliers/${supplierId}`;
}

function historyTypeFromQuery(value: string | null): HistoryFilter {
  return parseHistoryFilter(value) ?? '';
}

function Field({ label, value, tone, hint }: { label: string; value?: string | null; tone?: 'expired' | 'soon' | null; hint?: string | null }) {
  const text = value?.trim() || '';
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      {text ? (
        <p className={cn('mt-1 break-words text-sm', tone === 'expired' && 'font-medium text-destructive', tone === 'soon' && 'font-medium text-amber-700 dark:text-amber-300', !tone && 'text-foreground')}>
          {text}
        </p>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground/60">—</p>
      )}
      {text && hint ? (
        <div className="mt-1">
          <Badge label={hint} variant={tone === 'expired' ? 'red' : tone === 'soon' ? 'yellow' : 'gray'} />
        </div>
      ) : null}
    </div>
  );
}

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background';

function ProfileSkeleton() {
  return (
    <div className="flex w-full min-w-0 flex-col gap-6 pb-8" aria-busy="true" aria-label="Loading supplier">
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-end sm:p-6">
          <Skeleton className="size-20 shrink-0 rounded-2xl" />
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <Skeleton className="h-8 w-64 max-w-full" />
            <Skeleton className="h-4 w-80 max-w-full" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 px-5 pb-5 sm:grid-cols-4 sm:px-6">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-[74px] rounded-xl" />
          ))}
        </div>
        <div className="flex gap-1 border-t border-border bg-muted/40 px-3 py-2 sm:px-4">
          {Array.from({ length: 3 }).map((_, index) => (
            <Skeleton key={index} className="h-9 w-28 rounded-lg" />
          ))}
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="flex flex-col gap-4">
          <Skeleton className="h-40 rounded-2xl" />
          <Skeleton className="h-32 rounded-2xl" />
        </div>
        <Skeleton className="h-56 rounded-2xl" />
      </div>
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">{title}</h2>
        {action}
      </div>
      <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </section>
  );
}

export default function SupplierProfileView({ supplierId }: { supplierId: string }) {
  const currencyCode = useCompanyCurrency();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const user = session?.user;
  const canEdit = user ? canEditSuppliers(user) : false;
  const canDelete = user ? canDeleteSuppliers(user) : false;
  const [supplier, setSupplier] = useState<SupplierRecord | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [summaryFailed, setSummaryFailed] = useState(false);
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [backHref, setBackHref] = useState('/suppliers');
  const [ledgerReport, setLedgerReport] = useState<LedgerReport | null>(null);
  const [ledgerState, setLedgerState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const canOpenLedger = user ? canManageAccounting(user) : false;
  const ledgerAccountId = supplier?.payableLedger?.mode !== 'none' ? supplier?.payableLedger?.accountId ?? null : null;

  const tabParam = searchParams.get('tab');
  const tab: TabId = tabParam === 'documents' || tabParam === 'history' ? tabParam : 'overview';
  const folderParam = searchParams.get('folder');
  const folder: SupplierFolderKey = folderParam && isSupplierFolder(folderParam) ? folderParam : 'trade_license';
  const historyType = historyTypeFromQuery(searchParams.get('type'));

  useBreadcrumbLabel(supplier?.name);

  const load = useCallback(async () => {
    setState('loading');
    const [supplierRes, summaryRes] = await Promise.all([
      fetch(`/api/suppliers/${supplierId}`, { cache: 'no-store' }),
      fetch(`/api/suppliers/${supplierId}/summary`, { cache: 'no-store' }),
    ]);
    const supplierJson = await readApiJson<SupplierRecord>(supplierRes);
    if (!supplierRes.ok || !supplierJson?.success || !supplierJson.data) {
      setSupplier(null);
      setState('missing');
      return;
    }
    const summaryJson = await readApiJson<Summary>(summaryRes);
    if (!summaryRes.ok || !summaryJson?.success || !summaryJson.data) {
      setSummary(null);
      setSummaryFailed(true);
    } else {
      setSummaryFailed(false);
      setSummary(summaryJson.data);
    }
    setSupplier(supplierJson.data);
    setState('ready');
  }, [supplierId]);

  useEffect(() => {
    setBackHref(readSuppliersDirectoryUrl());
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!canOpenLedger || !ledgerAccountId) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        setLedgerState('loading');
        try {
          const params = new URLSearchParams({ from: LEDGER_FROM, to: LEDGER_TO });
          const res = await fetch(`/api/accounting/accounts/${encodeURIComponent(ledgerAccountId)}/activity?${params.toString()}`, { cache: 'no-store' });
          const json = await readApiJson<LedgerReport>(res);
          if (cancelled) return;
          if (!res.ok || !json?.success || !json.data) {
            setLedgerReport(null);
            setLedgerState('failed');
            return;
          }
          setLedgerReport(json.data);
          setLedgerState('ready');
        } catch {
          if (!cancelled) setLedgerState('failed');
        }
      })();
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [canOpenLedger, ledgerAccountId]);

  const go = (next: { tab?: TabId; folder?: SupplierFolderKey; type?: HistoryFilter }) => {
    const href = profileHref(supplierId, next.tab ?? tab, next.folder ?? folder, next.type ?? (next.tab && next.tab !== 'history' ? '' : historyType));
    // Only the query string changes, so update the URL in place. useSearchParams follows
    // window.history, and this skips the server round trip and the scroll reset that made the page jump.
    replaceUrlInPlace(href);
  };

  const editHref = `/suppliers/${supplierId}/edit`;

  if (state === 'loading') {
    return <ProfileSkeleton />;
  }
  if (state === 'missing' || !supplier) {
    return (
      <div className="rounded-2xl border border-border bg-card p-8 text-center shadow-sm">
        <p className="text-sm text-muted-foreground">This supplier could not be opened.</p>
        <Button type="button" variant="outline" size="sm" className="mt-4" data-nav-href="/suppliers" onClick={() => router.push('/suppliers')}>
          Back to suppliers
        </Button>
      </div>
    );
  }

  const contacts = contactsForDisplay(supplier);
  const figure = (value: number | undefined, money = false) => {
    if (summaryFailed || value == null) return '—';
    return money ? formatCurrency(value, currencyCode) : String(value);
  };
  const licenseDays = daysUntil(supplier.tradeLicenseExpiry);
  const trnDays = daysUntil(supplier.trnExpiry);
  const licenseTone = licenseDays == null ? null : licenseDays < 0 ? 'expired' : licenseDays <= 30 ? 'soon' : null;
  const trnTone = trnDays == null ? null : trnDays < 0 ? 'expired' : trnDays <= 30 ? 'soon' : null;
  const place = [supplier.city, supplier.country].filter(Boolean).join(', ');
  const alerts = [
    licenseTone ? { label: 'Trade license', hint: validityLabel(licenseDays), tone: licenseTone, folder: 'trade_license' as const } : null,
    trnTone ? { label: 'TRN', hint: validityLabel(trnDays), tone: trnTone, folder: 'trn' as const } : null,
  ].filter((item): item is { label: string; hint: string | null; tone: 'expired' | 'soon'; folder: SupplierFolderKey } => Boolean(item));

  const otherEntries = summaryFailed ? 0 : summary?.otherEntries ?? 0;
  const payableHint = otherEntries === 0
    ? 'Unpaid bills'
    : `Unpaid bills ${formatCurrency(summary?.unpaidBills ?? 0, currencyCode)}, manual entries ${formatCurrency(otherEntries, currencyCode)}`;
  const paidAhead = !summaryFailed && (summary?.openPayable ?? 0) < 0;
  const payableFilter: HistoryFilter = otherEntries === 0 ? '' : 'payment';
  const hasOpenPayable = !summaryFailed && (summary?.openPayable ?? 0) > 0;
  const stats: Array<{ label: string; value: string; hint: string; href: string; tab: TabId; type?: HistoryFilter; highlight?: boolean }> = [
    { label: paidAhead ? 'Paid ahead' : 'Open payable', value: paidAhead ? formatCurrency(Math.abs(summary?.openPayable ?? 0), currencyCode) : figure(summary?.openPayable, true), hint: payableHint, href: profileHref(supplierId, 'history', folder, payableFilter), tab: 'history', type: payableFilter, highlight: hasOpenPayable },
    { label: 'Purchase orders', value: figure(summary?.lpoCount), hint: 'All time', href: profileHref(supplierId, 'history', folder, 'purchase'), tab: 'history', type: 'purchase' },
    { label: 'Receipts', value: figure(summary?.receiptCount), hint: 'Goods received', href: profileHref(supplierId, 'history', folder, 'purchase'), tab: 'history', type: 'purchase' },
    { label: 'Files', value: figure(summary?.fileCount), hint: 'On Drive', href: profileHref(supplierId, 'documents', folder, ''), tab: 'documents' },
  ];

  return (
    <div className="flex w-full min-w-0 flex-col gap-6 pb-8">
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="bg-gradient-to-br from-card via-card to-emerald-500/10">
          <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-end sm:justify-between sm:p-6">
            <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-end">
              <div className="flex size-20 shrink-0 items-center justify-center rounded-2xl border border-emerald-500/20 bg-gradient-to-br from-emerald-600 to-emerald-950 text-2xl font-semibold tracking-tight text-white shadow-sm">
                {initials(supplier.name)}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 title={supplier.name} className="line-clamp-2 break-words text-2xl font-semibold tracking-tight sm:text-3xl">{supplier.name}</h1>
                  <Badge label={supplier.isActive ? 'Active' : 'Inactive'} variant={supplier.isActive ? 'green' : 'gray'} />
                  <Badge label={supplier.source === 'PARTY_API_SYNC' ? 'Synced' : 'Local'} variant={supplier.source === 'PARTY_API_SYNC' ? 'blue' : 'gray'} />
                </div>
                <div className="mt-2 flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                  {supplier.contactPerson ? <span>{supplier.contactPerson}</span> : <span>No primary contact</span>}
                  {supplier.phone ? (
                    <a href={`tel:${supplier.phone}`} className="inline-flex items-center gap-1 hover:text-foreground">
                      <Phone className="size-3.5" />
                      {supplier.phone}
                    </a>
                  ) : null}
                  {supplier.email ? (
                    <a href={`mailto:${supplier.email}`} className="inline-flex min-w-0 max-w-full items-center gap-1 hover:text-foreground">
                      <Mail className="size-3.5 shrink-0" />
                      <span className="break-all">{supplier.email}</span>
                    </a>
                  ) : null}
                  {place ? (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="size-3.5" />
                      {place}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <Button type="button" variant="secondary" data-nav-href={backHref} onClick={() => router.push(backHref)}>
                <ArrowLeft className="size-4" />
                Back
              </Button>
              {canEdit ? (
                <Button type="button" variant="outline" data-nav-href={editHref} onClick={() => router.push(editHref)}>
                  <Pencil className="size-4" />
                  Edit
                </Button>
              ) : null}
              {canDelete ? (
                <Button
                  type="button"
                  variant="outline"
                  className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 className="size-4" />
                  Delete
                </Button>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 px-5 pb-5 sm:grid-cols-4 sm:px-6">
            {stats.map((stat) => (
              <button
                key={stat.label}
                type="button"
                data-nav-href={stat.href}
                onClick={() => go({ tab: stat.tab, type: stat.type ?? '' })}
                className={cn(
                  'rounded-xl border px-3 py-2.5 text-left transition-colors',
                  stat.highlight
                    ? 'border-amber-500/40 bg-amber-500/10 hover:border-amber-500/60'
                    : 'border-border bg-background/70 hover:border-emerald-500/40 hover:bg-background',
                  focusRing,
                )}
              >
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{stat.label}</p>
                <p className={cn('mt-1 truncate text-lg font-semibold tabular-nums', stat.highlight && 'text-amber-800 dark:text-amber-200')}>{stat.value}</p>
                <p className="text-[11px] text-muted-foreground">{stat.hint}</p>
              </button>
            ))}
          </div>
        </div>

        <div role="tablist" aria-label="Supplier sections" className="flex gap-1 overflow-x-auto border-t border-border bg-muted/40 px-3 py-2 sm:flex-wrap sm:px-4">
          {TABS.map((item) => {
            const href = profileHref(supplierId, item.id, folder, item.id === 'history' ? historyType : '');
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                data-nav-href={href}
                onClick={() => go({ tab: item.id })}
                className={cn(
                  'shrink-0 rounded-lg px-4 py-2 text-left text-sm transition-colors',
                  tab === item.id ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:bg-background/60 hover:text-foreground',
                  focusRing,
                )}
              >
                <span className="whitespace-nowrap font-medium">{item.label}</span>
                <span className="mt-0.5 hidden text-[11px] font-normal text-muted-foreground sm:block">{item.hint}</span>
              </button>
            );
          })}
        </div>
      </div>

      {alerts.length > 0 ? (
        <div className="flex flex-col gap-2">
          {alerts.map((alert) => {
            const href = profileHref(supplierId, 'documents', alert.folder, '');
            return (
              <Alert
                key={alert.label}
                variant={alert.tone === 'expired' ? 'destructive' : 'default'}
                className={cn(
                  'flex items-center gap-3 rounded-xl',
                  alert.tone === 'soon' && 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200',
                )}
              >
                <AlertTriangle className="size-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <AlertTitle className="mb-0">{alert.label}</AlertTitle>
                  <AlertDescription className="mt-1 text-current opacity-90">{alert.hint}</AlertDescription>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="shrink-0 text-current hover:bg-current/10 hover:text-current"
                  data-nav-href={href}
                  onClick={() => go({ tab: 'documents', folder: alert.folder })}
                >
                  Open folder
                  <ArrowRight className="size-4" />
                </Button>
              </Alert>
            );
          })}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div key={tab} className="flex min-h-[28rem] min-w-0 flex-col gap-4 transition-[opacity,translate] duration-200 ease-out starting:translate-y-1 starting:opacity-0">
          {tab === 'overview' ? (
            <>
              <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">Contacts</h2>
                {contacts.length === 0 ? (
                  <p className="mt-3 text-sm text-muted-foreground">No contacts saved.</p>
                ) : (
                  <div className="mt-3 overflow-hidden rounded-xl border border-border">
                    <ListTable>
                    <table className="w-full text-left text-sm">
                      <thead className="bg-muted/50 text-[11px] uppercase tracking-wide text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 font-medium">Name</th>
                          <th className="px-3 py-2 font-medium">Email</th>
                          <th className="px-3 py-2 font-medium">Phone</th>
                        </tr>
                      </thead>
                      <tbody>
                        {contacts.map((contact, index) => (
                          <tr key={`${contact.name}-${index}`} className="border-t border-border">
                            <td className="px-3 py-2 font-medium">
                              <span className="inline-flex flex-wrap items-center gap-2">
                                {contact.name}
                                {contact.primary ? <Badge label="Primary" variant="green" /> : null}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-muted-foreground">
                              {contact.email ? <a href={`mailto:${contact.email}`} className="break-all hover:text-foreground">{contact.email}</a> : <span className="text-muted-foreground/60">—</span>}
                            </td>
                            <td className="px-3 py-2 text-muted-foreground">
                              {contact.phone ? <a href={`tel:${contact.phone}`} className="whitespace-nowrap hover:text-foreground">{contact.phone}</a> : <span className="text-muted-foreground/60">—</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </ListTable>
                  </div>
                )}
              </section>

              <AccountLedgerCard link={supplier.payableLedger} canOpen={canOpenLedger} report={ledgerReport} reportState={ledgerState} openPayable={summaryFailed ? null : summary?.openPayable ?? null} />

              <Section title="Address">
                <Field label="City" value={supplier.city} />
                <Field label="Country" value={supplier.country} />
                <div className="sm:col-span-2 lg:col-span-3">
                  <Field label="Street address" value={supplier.address} />
                </div>
              </Section>

              <Section
                title="Compliance"
                action={
                  canEdit ? (
                    <button type="button" className="text-xs font-medium text-foreground underline-offset-2 hover:underline" data-nav-href={editHref} onClick={() => router.push(editHref)}>
                      Edit
                    </button>
                  ) : null
                }
              >
                <Field label="Trade license" value={supplier.tradeLicenseNumber} />
                <Field label="Authority" value={supplier.tradeLicenseAuthority} />
                <Field label="License expiry" value={formatDate(supplier.tradeLicenseExpiry)} tone={licenseTone} hint={validityLabel(licenseDays)} />
                <Field label="TRN" value={supplier.trnNumber} />
                <Field label="TRN expiry" value={formatDate(supplier.trnExpiry)} tone={trnTone} hint={validityLabel(trnDays)} />
              </Section>

            </>
          ) : null}

          {tab === 'documents' ? (
            <SupplierDocuments
              supplierId={supplierId}
              folder={folder}
              onFolderChange={(next) => go({ tab: 'documents', folder: next })}
              canEdit={canEdit}
              licenseLine={supplier.tradeLicenseNumber ? `Trade license ${supplier.tradeLicenseNumber}` : null}
              trnLine={supplier.trnNumber ? `TRN ${supplier.trnNumber}` : null}
              editHref={editHref}
              onEdit={() => router.push(editHref)}
            />
          ) : null}

          {tab === 'history' ? (
            <SupplierHistory supplierId={supplierId} type={historyType} onTypeChange={(next) => go({ tab: 'history', type: next })} />
          ) : null}
        </div>

        <aside className="flex flex-col gap-4">
          <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Record</h3>
            <dl className="mt-4 flex flex-col gap-3 text-sm">
              <div>
                <dt className="text-muted-foreground">Created</dt>
                <dd className="font-mono text-xs">{formatDateTime(supplier.createdAt) || 'Not set'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Last updated</dt>
                <dd className="font-mono text-xs">{formatDateTime(supplier.updatedAt) || 'Not set'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">External ID</dt>
                <dd className="font-mono text-xs">{supplier.externalPartyId ?? 'Not linked'}</dd>
              </div>
              {supplier.source === 'PARTY_API_SYNC' ? (
                <div>
                  <dt className="text-muted-foreground">Last synced</dt>
                  <dd className="font-mono text-xs">{formatDateTime(supplier.externalSyncedAt) || 'Not synced yet'}</dd>
                </div>
              ) : null}
            </dl>
          </div>
          <div className="rounded-2xl border border-dashed border-border bg-muted/30 p-5 text-xs leading-relaxed text-muted-foreground">
            Header figures are all time. Supply history can be filtered by date. Files are stored in Google Drive.
          </div>
        </aside>
      </div>

      <SupplierDeleteModal
        supplier={deleteOpen ? { id: supplier.id, name: supplier.name } : null}
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onFinished={(result) => {
          setDeleteOpen(false);
          if (result.permanent) router.push(backHref);
          else void load();
        }}
      />
    </div>
  );
}
