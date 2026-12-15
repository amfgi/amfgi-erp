'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Mail, MapPin, Phone } from 'lucide-react';

import { useBreadcrumbLabel } from '@/components/layout/BreadcrumbLabel';
import SupplierDeleteModal from '@/components/suppliers/SupplierDeleteModal';
import SupplierDocuments from '@/components/suppliers/SupplierDocuments';
import SupplierHistory from '@/components/suppliers/SupplierHistory';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/shadcn/button';
import { canDeleteSuppliers, canEditSuppliers } from '@/lib/auth/supplierAccess';
import { isSupplierFolder, type SupplierFolderKey } from '@/lib/suppliers/supplierFolders';
import { localTodayYmd, SUPPLIER_HISTORY_TYPES, type SupplierHistoryType } from '@/lib/suppliers/supplierHistoryRules';
import { readSuppliersDirectoryUrl } from '@/lib/suppliers/suppliersDirectoryUrl';
import { cn } from '@/lib/utils';
import { formatCurrency, formatDate, formatDateTime } from '@/lib/utils/formatters';
import { readApiJson } from '@/lib/utils/readApiResponse';
import { useSession } from 'next-auth/react';

type PayableLink = {
  mode?: string;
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

type Summary = {
  fileCount: number;
  lpoCount: number;
  receiptCount: number;
  openPayable: number;
};

const TABS = [
  { id: 'overview', label: 'Overview', hint: 'Identity, contacts, compliance' },
  { id: 'documents', label: 'Documents', hint: 'Licenses, invoices, and files' },
  { id: 'history', label: 'Supply history', hint: 'Orders, receipts, and payments' },
] as const;

type TabId = (typeof TABS)[number]['id'];
type HistoryFilter = '' | SupplierHistoryType;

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

function contactsForDisplay(supplier: SupplierRecord): Array<{ name: string; email: string; phone: string }> {
  const rows = Array.isArray(supplier.contactsJson) ? supplier.contactsJson : [];
  if (rows.length > 0) {
    return rows.map((row) => ({
      name: String(row.contact_name ?? '').trim() || 'Unnamed contact',
      email: String(row.email ?? '').trim(),
      phone: String(row.phone ?? '').trim(),
    }));
  }
  if (supplier.contactPerson?.trim() || supplier.phone?.trim() || supplier.email?.trim()) {
    return [
      {
        name: supplier.contactPerson?.trim() || 'Unnamed contact',
        email: supplier.email?.trim() || '',
        phone: supplier.phone?.trim() || '',
      },
    ];
  }
  return [];
}

function ledgerText(link: PayableLink | null | undefined): string {
  if (!link || link.mode === 'none' || !link.accountName) return '';
  const name = link.inactive ? `${link.accountName} (Inactive)` : link.accountName;
  const shared = (link.sharedWith ?? []).map((person) => person.name).filter(Boolean);
  return shared.length > 0 ? `${name}. Also used by ${shared.join(', ')}.` : name;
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
  if (value && (SUPPLIER_HISTORY_TYPES as readonly string[]).includes(value)) return value as SupplierHistoryType;
  return '';
}

function Field({ label, value, tone, hint }: { label: string; value: string; tone?: 'expired' | 'soon' | null; hint?: string | null }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn('mt-1 text-sm', tone === 'expired' && 'font-medium text-destructive', tone === 'soon' && 'font-medium text-amber-700 dark:text-amber-300', !tone && 'text-foreground')}>
        {value}
      </p>
      {hint ? <p className={cn('mt-0.5 text-xs', tone === 'expired' ? 'text-destructive' : tone === 'soon' ? 'text-amber-700 dark:text-amber-300' : 'text-muted-foreground')}>{hint}</p> : null}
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

  const go = (next: { tab?: TabId; folder?: SupplierFolderKey; type?: HistoryFilter }) => {
    const href = profileHref(supplierId, next.tab ?? tab, next.folder ?? folder, next.type ?? (next.tab && next.tab !== 'history' ? '' : historyType));
    router.replace(href, { scroll: false });
  };

  const editHref = `/suppliers/${supplierId}/edit`;

  if (state === 'loading') {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-muted-foreground">
        <div className="flex items-center gap-3">
          <span className="size-8 animate-spin rounded-full border-2 border-emerald-500/30 border-t-emerald-400" />
          Loading supplier…
        </div>
      </div>
    );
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
  const ledger = ledgerText(supplier.payableLedger);
  const figure = (value: number | undefined, money = false) => {
    if (summaryFailed || value == null) return '—';
    return money ? formatCurrency(value) : String(value);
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

  const stats: Array<{ label: string; value: string; hint: string; href: string; tab: TabId; type?: HistoryFilter }> = [
    { label: 'Open payable', value: figure(summary?.openPayable, true), hint: 'Unpaid bills', href: profileHref(supplierId, 'history', folder, ''), tab: 'history', type: '' },
    { label: 'Purchase orders', value: figure(summary?.lpoCount), hint: 'All time', href: profileHref(supplierId, 'history', folder, 'lpo'), tab: 'history', type: 'lpo' },
    { label: 'Receipts', value: figure(summary?.receiptCount), hint: 'Goods received', href: profileHref(supplierId, 'history', folder, 'receipt'), tab: 'history', type: 'receipt' },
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
                  <h1 className="truncate text-2xl font-semibold tracking-tight sm:text-3xl">{supplier.name}</h1>
                  <Badge label={supplier.isActive ? 'Active' : 'Inactive'} variant={supplier.isActive ? 'green' : 'gray'} />
                  <Badge label={supplier.source === 'PARTY_API_SYNC' ? 'Synced' : 'Local'} variant={supplier.source === 'PARTY_API_SYNC' ? 'blue' : 'gray'} />
                </div>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                  {supplier.contactPerson ? <span>{supplier.contactPerson}</span> : <span>No primary contact</span>}
                  {supplier.phone ? (
                    <a href={`tel:${supplier.phone}`} className="inline-flex items-center gap-1 hover:text-foreground">
                      <Phone className="size-3.5" />
                      {supplier.phone}
                    </a>
                  ) : null}
                  {supplier.email ? (
                    <a href={`mailto:${supplier.email}`} className="inline-flex items-center gap-1 hover:text-foreground">
                      <Mail className="size-3.5" />
                      {supplier.email}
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
                  Edit
                </Button>
              ) : null}
              {canDelete ? (
                <Button type="button" variant="destructive" onClick={() => setDeleteOpen(true)}>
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
                className="rounded-xl border border-border bg-background/70 px-3 py-2.5 text-left transition-colors hover:border-emerald-500/40 hover:bg-background"
              >
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{stat.label}</p>
                <p className="mt-1 truncate text-lg font-semibold tabular-nums">{stat.value}</p>
                <p className="text-[11px] text-muted-foreground">{stat.hint}</p>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-1 border-t border-border bg-muted/40 px-3 py-2 sm:px-4">
          {TABS.map((item) => {
            const href = profileHref(supplierId, item.id, folder, item.id === 'history' ? historyType : '');
            return (
              <button
                key={item.id}
                type="button"
                data-nav-href={href}
                onClick={() => go({ tab: item.id })}
                className={cn(
                  'rounded-lg px-4 py-2 text-left text-sm transition-colors',
                  tab === item.id ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:bg-background/60 hover:text-foreground',
                )}
              >
                <span className="font-medium">{item.label}</span>
                <span className="mt-0.5 block text-[11px] font-normal text-muted-foreground">{item.hint}</span>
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
              <button
                key={alert.label}
                type="button"
                data-nav-href={href}
                onClick={() => go({ tab: 'documents', folder: alert.folder })}
                className={cn(
                  'rounded-xl border px-4 py-3 text-left text-sm',
                  alert.tone === 'expired' ? 'border-destructive/30 bg-destructive/10 text-destructive' : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200',
                )}
              >
                <span className="font-medium">{alert.label}</span>
                <span className="ml-2">{alert.hint}</span>
                <span className="ml-2 text-xs opacity-80">Open folder</span>
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="flex min-w-0 flex-col gap-4">
          {tab === 'overview' ? (
            <>
              <Section title="Contact">
                <Field label="Primary contact" value={supplier.contactPerson || 'Not set'} />
                <Field label="Email" value={supplier.email || 'Not set'} />
                <Field label="Phone" value={supplier.phone || 'Not set'} />
              </Section>

              <Section title="Address">
                <Field label="City" value={supplier.city || 'Not set'} />
                <Field label="Country" value={supplier.country || 'Not set'} />
                <div className="sm:col-span-2 lg:col-span-3">
                  <Field label="Street address" value={supplier.address || 'Not set'} />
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
                <Field label="Trade license" value={supplier.tradeLicenseNumber || 'Not set'} />
                <Field label="Authority" value={supplier.tradeLicenseAuthority || 'Not set'} />
                <Field label="License expiry" value={formatDate(supplier.tradeLicenseExpiry) || 'Not set'} tone={licenseTone} hint={validityLabel(licenseDays)} />
                <Field label="TRN" value={supplier.trnNumber || 'Not set'} />
                <Field label="TRN expiry" value={formatDate(supplier.trnExpiry) || 'Not set'} tone={trnTone} hint={validityLabel(trnDays)} />
              </Section>

              <Section title="Payable">
                <div className="sm:col-span-2 lg:col-span-3">
                  <Field label="Ledger" value={ledger || 'No payable ledger yet.'} />
                </div>
              </Section>

              <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">Contacts</h2>
                {contacts.length === 0 ? (
                  <p className="mt-3 text-sm text-muted-foreground">No contacts saved.</p>
                ) : (
                  <div className="mt-3 overflow-hidden rounded-xl border border-border">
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
                            <td className="px-3 py-2 font-medium">{contact.name}</td>
                            <td className="px-3 py-2 text-muted-foreground">
                              {contact.email ? <a href={`mailto:${contact.email}`} className="hover:text-foreground">{contact.email}</a> : 'Not set'}
                            </td>
                            <td className="px-3 py-2 text-muted-foreground">
                              {contact.phone ? <a href={`tel:${contact.phone}`} className="hover:text-foreground">{contact.phone}</a> : 'Not set'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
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
              <div>
                <dt className="text-muted-foreground">Open payable</dt>
                <dd className="text-2xl font-semibold tabular-nums">{figure(summary?.openPayable, true)}</dd>
              </div>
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
