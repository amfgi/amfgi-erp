'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useBreadcrumbLabel } from '@/components/layout/BreadcrumbLabel';
import toast from 'react-hot-toast';
import { formatDateTime } from '@/lib/utils/formatters';
import { Badge } from '@/components/ui/Badge';
import SearchSelect from '@/components/ui/SearchSelect';
import { Button } from '@/components/ui/shadcn/button';
import {
  emptyCustomerPartyFormState,
  customerPartyFormToApiBody,
  customerToPartyFormState,
  type PartyContactRow,
  type CustomerPartyFormState,
} from '@/lib/partyFormUi';
import {
  useCreateCustomerMutation,
  useGetReceivableLedgersQuery,
  useGetCustomerByIdQuery,
  useUpdateCustomerMutation,
  type ReceivableLedgerBody,
} from '@/store/hooks';

import { DateField } from '@/components/ui/DateField';
type CustomerEditorMode = 'create' | 'edit';

const INPUT_CLASS =
  'mt-1.5 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-emerald-300 focus:ring-2 focus:ring-emerald-500/20 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:placeholder:text-slate-600 dark:disabled:bg-slate-900';
const LABEL_CLASS =
  'text-xs font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-500';

function Section({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-[1.75rem] border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950/75">
      <div className="border-b border-slate-200 bg-slate-50/80 px-5 py-4 dark:border-slate-800 dark:bg-slate-900/55">
        <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-emerald-700 dark:text-emerald-300">
          {eyebrow}
        </p>
        <h2 className="mt-1 text-lg font-semibold text-slate-950 dark:text-white">{title}</h2>
        {description ? (
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{description}</p>
        ) : null}
      </div>
      <div className="space-y-4 p-5">{children}</div>
    </section>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block text-sm">
      <span className={LABEL_CLASS}>{label}</span>
      {hint ? <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{hint}</span> : null}
      {children}
    </label>
  );
}

function extractApiErrorMessage(error: unknown, fallback: string) {
  if (
    typeof error === 'object' &&
    error !== null &&
    'data' in error &&
    typeof (error as { data?: { error?: unknown } }).data?.error === 'string'
  ) {
    return (error as { data: { error: string } }).data.error;
  }

  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}

export default function CustomerEditor({
  mode,
  customerId,
}: {
  mode: CustomerEditorMode;
  customerId?: string;
}) {
  const router = useRouter();
  const isEdit = mode === 'edit';
  const { data: customer, isFetching } = useGetCustomerByIdQuery(customerId ?? '', {
    skip: !customerId,
  });
  const [createCustomer, { isLoading: isCreating }] = useCreateCustomerMutation();
  const [updateCustomer, { isLoading: isUpdating }] = useUpdateCustomerMutation();
  const { data: receivableLedgers = [] } = useGetReceivableLedgersQuery(customerId ?? '');
  const [ledgerChoice, setLedgerChoice] = useState<'own' | 'existing' | 'unset'>('own');
  const [existingLedgerId, setExistingLedgerId] = useState('');
  const baseForm = useMemo(
    () => (isEdit && customer ? customerToPartyFormState(customer) : emptyCustomerPartyFormState()),
    [isEdit, customer],
  );
  const baseIsActive = isEdit && customer ? customer.isActive : true;
  const [formDraft, setFormDraft] = useState<CustomerPartyFormState | null>(null);
  const [isActiveDraft, setIsActiveDraft] = useState<boolean | null>(null);
  const form = formDraft ?? baseForm;
  useBreadcrumbLabel(isEdit ? form.name : null);
  const isActive = isActiveDraft ?? baseIsActive;

  useEffect(() => {
    if (!customer) return;
    if (customer.receivableLedger?.mode === 'existing') {
      setLedgerChoice('existing');
      setExistingLedgerId(customer.receivableLedger.accountId ?? '');
      return;
    }
    // No ledger yet stays that way until one is picked here or the first invoice opens it.
    setLedgerChoice(!customer.receivableLedger || customer.receivableLedger.mode === 'none' ? 'unset' : 'own');
    setExistingLedgerId('');
  }, [customer]);

  const saving = isCreating || isUpdating;
  const ledgerItems = useMemo(() => {
    const items = receivableLedgers.map((ledger) => {
      const shared = ledger.sharedWith.map((person) => person.name).filter(Boolean).join(', ');
      return {
        id: ledger.id,
        label: ledger.name,
        searchText: `${ledger.code ?? ''} ${ledger.name} ${shared}`.trim(),
        shared: shared ? `Also used by ${shared}` : '',
      };
    });
    const current = customer?.receivableLedger;
    if (
      current?.mode === 'existing'
      && current.accountId
      && current.accountName
      && !items.some((item) => item.id === current.accountId)
    ) {
      items.unshift({
        id: current.accountId,
        label: current.inactive ? `${current.accountName} (Inactive)` : current.accountName,
        searchText: current.accountName,
        shared: '',
      });
    }
    return items;
  }, [receivableLedgers, customer?.receivableLedger]);
  const pageTitle = isEdit ? 'Edit customer' : 'Create customer';
  const pageDescription = isEdit
    ? 'Update identity, compliance, ledger, and contact details for this customer.'
    : 'Add a customer with their compliance details, ledger, and contacts.';

  const headerBadges = useMemo(() => {
    if (!customer || !isEdit) return [];
    return [
      customer.source === 'PARTY_API_SYNC'
        ? { label: 'Synced from API', variant: 'blue' as const }
        : { label: 'Local record', variant: 'gray' as const },
      isActive
        ? { label: 'Active', variant: 'green' as const }
        : { label: 'Inactive', variant: 'yellow' as const },
    ];
  }, [isActive, isEdit, customer]);

  const updateContactRow = (index: number, patch: Partial<PartyContactRow>) => {
    setFormDraft((prevDraft) => {
      const prev = prevDraft ?? baseForm;
      const contacts = [...prev.contacts];
      contacts[index] = { ...contacts[index], ...patch, sort_order: index };
      return { ...prev, contacts };
    });
  };

  const addContactRow = () => {
    setFormDraft((prevDraft) => {
      const prev = prevDraft ?? baseForm;
      return {
        ...prev,
        contacts: [
          ...prev.contacts,
          { contact_name: '', email: '', phone: '', sort_order: prev.contacts.length },
        ],
      };
    });
  };

  const removeContactRow = (index: number) => {
    setFormDraft((prevDraft) => {
      const prev = prevDraft ?? baseForm;
      return {
        ...prev,
        contacts: prev.contacts
          .filter((_, rowIndex) => rowIndex !== index)
          .map((row, rowIndex) => ({ ...row, sort_order: rowIndex })),
      };
    });
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    let receivableLedger: ReceivableLedgerBody | undefined;
    if (ledgerChoice === 'existing') {
      if (!existingLedgerId) {
        toast.error('Choose a receivable ledger.');
        return;
      }
      receivableLedger = { mode: 'existing', accountId: existingLedgerId };
    } else if (ledgerChoice === 'own') {
      receivableLedger = { mode: 'own' };
    }
    // An emptied address is sent as empty, so clearing it saves.
    const payload = { ...customerPartyFormToApiBody(form), address: form.address.trim(), isActive, ...(receivableLedger ? { receivableLedger } : {}) };

    try {
      if (isEdit && customerId) {
        await updateCustomer({ id: customerId, data: payload }).unwrap();
        toast.success('Customer updated');
        router.push(`/customers/${customerId}`);
      } else {
        const created = await createCustomer(payload).unwrap();
        toast.success('Customer created');
        router.push(created?.id ? `/customers/${created.id}` : '/customers');
      }
      router.refresh();
    } catch (error) {
      toast.error(extractApiErrorMessage(error, isEdit ? 'Failed to update customer' : 'Failed to create customer'));
    }
  };

  if (isEdit && isFetching && !customer) {
    return (
      <div className="space-y-6">
        <section className="rounded-[1.75rem] border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-950/75">
          <div className="h-3 w-32 rounded-full bg-slate-200 dark:bg-slate-800" />
          <div className="mt-4 h-10 w-64 rounded-2xl bg-slate-200 dark:bg-slate-800" />
          <div className="mt-3 h-4 w-full max-w-3xl rounded-full bg-slate-200 dark:bg-slate-800" />
        </section>
      </div>
    );
  }

  if (isEdit && !isFetching && !customer) {
    return (
      <div className="rounded-[1.75rem] border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-950/75">
        <p className="text-sm font-semibold uppercase tracking-[0.18em] text-slate-500">Customers</p>
        <h1 className="mt-3 text-2xl font-semibold text-slate-950 dark:text-white">Customer not found</h1>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          The customer may have been removed or is not available for the active company.
        </p>
        <Link
          href="/customers"
          className="mt-5 inline-flex rounded-2xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:border-emerald-300 hover:text-emerald-700 dark:border-slate-700 dark:text-slate-200 dark:hover:border-emerald-500 dark:hover:text-emerald-300"
        >
          Back to customers
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="overflow-hidden rounded-[2rem] border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950/75">
        <div className="grid gap-px lg:grid-cols-[minmax(0,1.25fr)_22rem] dark:bg-slate-800/80">
          <div className="bg-[radial-gradient(circle_at_top_left,rgba(16,185,129,0.16),transparent_34%),linear-gradient(135deg,#ffffff,#f0fdf4)] px-6 py-6 dark:bg-[radial-gradient(circle_at_top_left,rgba(16,185,129,0.18),transparent_32%),linear-gradient(135deg,#020617,#0f172a)] sm:px-8">
            <Link
              href="/customers"
              className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-700 hover:text-emerald-600 dark:text-emerald-300 dark:hover:text-emerald-200"
            >
              Customers
            </Link>
            <h1 className="mt-4 text-3xl font-semibold tracking-tight text-slate-950 dark:text-white">
              {pageTitle}
            </h1>
            <p className="mt-3 max-w-3xl text-sm leading-7 text-slate-600 dark:text-slate-300">
              {pageDescription}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {headerBadges.map((badge) => (
                <Badge key={badge.label} label={badge.label} variant={badge.variant} />
              ))}
            </div>
          </div>

          <aside className="space-y-4 bg-slate-50/80 px-6 py-6 dark:bg-slate-900/70 sm:px-8">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">About this form</p>
              <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-slate-300">
                License, TRN, and contacts match the party API, so a synced customer keeps the same details here. Address is kept in AMFGI only.
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/80">
              <p className="text-[11px] uppercase tracking-[0.18em] text-slate-500">Record source</p>
              <dl className="mt-3 space-y-3">
                <div>
                  <dt className="text-xs text-slate-500">Source</dt>
                  <dd className="mt-1 text-sm font-medium text-slate-900 dark:text-white">
                    {customer?.source === 'PARTY_API_SYNC' ? 'Synced from API' : 'Local'}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">External ID</dt>
                  <dd className="mt-1 text-sm font-medium text-slate-900 dark:text-white">
                    {customer?.externalPartyId ?? 'Not linked'}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Last synced</dt>
                  <dd className="mt-1 text-sm font-medium text-slate-900 dark:text-white">
                    {customer?.externalSyncedAt ? formatDateTime(customer.externalSyncedAt) : 'Never'}
                  </dd>
                </div>
              </dl>
            </div>
          </aside>
        </div>
      </section>

      <form onSubmit={handleSubmit} className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-6">
          <Section
            eyebrow="Identity"
            title="Basic customer details"
            description="Core customer information used in the ERP and in integration matching."
          >
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Customer name" hint="Required">
                <input
                  required
                  value={form.name}
                  onChange={(event) => setFormDraft((prev) => ({ ...(prev ?? baseForm), name: event.target.value }))}
                  className={INPUT_CLASS}
                  placeholder="e.g. ABC Supplies Ltd"
                />
              </Field>
              <Field label="Email">
                <input
                  type="email"
                  value={form.email}
                  onChange={(event) => setFormDraft((prev) => ({ ...(prev ?? baseForm), email: event.target.value }))}
                  className={INPUT_CLASS}
                  placeholder="customer@example.com"
                />
              </Field>
            </div>
            <Field label="Address">
              <textarea
                value={form.address}
                onChange={(event) => setFormDraft((prev) => ({ ...(prev ?? baseForm), address: event.target.value }))}
                rows={3}
                className={`${INPUT_CLASS} resize-none`}
                placeholder="Industrial Area 4, Sharjah"
              />
            </Field>
          </Section>

          <Section
            eyebrow="Compliance"
            title="License and tax"
            description="Expiry dates show a warning on the customer page 30 days before."
          >
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Trade license number">
                <input
                  value={form.trade_license_number}
                  onChange={(event) =>
                    setFormDraft((prev) => ({ ...(prev ?? baseForm), trade_license_number: event.target.value }))
                  }
                  className={INPUT_CLASS}
                />
              </Field>
              <Field label="Trade license authority">
                <input
                  value={form.trade_license_authority}
                  onChange={(event) =>
                    setFormDraft((prev) => ({ ...(prev ?? baseForm), trade_license_authority: event.target.value }))
                  }
                  className={INPUT_CLASS}
                />
              </Field>
              <Field label="Trade license expiry">
                <DateField
                  value={form.trade_license_expiry}
                  onChange={(event) =>
                    setFormDraft((prev) => ({ ...(prev ?? baseForm), trade_license_expiry: event.target.value }))
                  }
                  className={INPUT_CLASS}
                />
              </Field>
              <Field label="TRN number">
                <input
                  value={form.trn_number}
                  onChange={(event) =>
                    setFormDraft((prev) => ({ ...(prev ?? baseForm), trn_number: event.target.value }))
                  }
                  className={INPUT_CLASS}
                />
              </Field>
              <Field label="TRN expiry">
                <DateField
                  value={form.trn_expiry}
                  onChange={(event) =>
                    setFormDraft((prev) => ({ ...(prev ?? baseForm), trn_expiry: event.target.value }))
                  }
                  className={INPUT_CLASS}
                />
              </Field>
              <Field label="Status" hint="Allows local deactivation without deleting the record">
                <select
                  value={isActive ? 'true' : 'false'}
                  onChange={(event) => setIsActiveDraft(event.target.value === 'true')}
                  className={INPUT_CLASS}
                >
                  <option value="true">Active</option>
                  <option value="false">Inactive</option>
                </select>
              </Field>
            </div>
          </Section>

          <Section
            eyebrow="Accounts receivable"
            title="Customer ledger"
            description="Invoices for this customer post to this ledger. Several customers can share one account."
          >
            {isEdit && ledgerChoice === 'unset' ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">No receivable ledger yet. One opens with the first invoice, or choose it here.</p>
            ) : null}
            <label className="grid grid-cols-[18px_minmax(0,1fr)] gap-3 rounded-2xl border border-slate-200 p-3 dark:border-slate-800">
              <input
                type="radio"
                name="customer-receivable-ledger"
                className="mt-1"
                checked={ledgerChoice === 'own'}
                onChange={() => setLedgerChoice('own')}
              />
              <span>
                <span className="block text-sm font-medium text-slate-900 dark:text-white">
                  {customer?.receivableLedger?.dedicated
                    ? "This customer's ledger"
                    : `Create a ledger named ${form.name.trim() || 'this customer'}`}
                </span>
                {ledgerChoice === 'own' ? (
                  <span className="mt-2 block rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-700 dark:border-slate-800 dark:text-slate-200">
                    {customer?.receivableLedger?.dedicated
                      ? customer.receivableLedger.dedicated.accountName
                      : `Accounts Receivable:${form.name.trim() || 'Customer name'}`}
                  </span>
                ) : null}
              </span>
            </label>
            <label className="grid grid-cols-[18px_minmax(0,1fr)] gap-3 rounded-2xl border border-slate-200 p-3 dark:border-slate-800">
              <input
                type="radio"
                name="customer-receivable-ledger"
                className="mt-1"
                checked={ledgerChoice === 'existing'}
                onChange={() => setLedgerChoice('existing')}
              />
              <span>
                <span className="block text-sm font-medium text-slate-900 dark:text-white">Use an existing receivable ledger</span>
                <span className="mt-1 block text-xs text-slate-500">No new ledger is created for this customer.</span>
                {ledgerChoice === 'existing' ? (
                  <span className="mt-3 block">
                    <SearchSelect
                      items={ledgerItems}
                      value={existingLedgerId}
                      onChange={setExistingLedgerId}
                      placeholder="Search receivable ledgers"
                      openOnFocus
                      minCharactersToSearch={0}
                      dropdownInPortal
                      inputProps={{ className: INPUT_CLASS }}
                      renderItem={(item) => (
                        <span className="block">
                          <span className="block">{item.label}</span>
                          {item.shared ? <span className="block text-xs text-slate-500">{item.shared}</span> : null}
                        </span>
                      )}
                    />
                  </span>
                ) : null}
              </span>
            </label>
          </Section>

          <Section
            eyebrow="Contacts"
            title="Contact people"
            description="The first filled row is the primary contact."
          >
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Save one or more contacts. Empty rows are ignored on submit.
              </p>
              <button
                type="button"
                onClick={addContactRow}
                className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700 transition hover:border-emerald-300 hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300 dark:hover:border-emerald-400 dark:hover:bg-emerald-500/15"
              >
                Add contact
              </button>
            </div>

            <div className="space-y-3">
              {form.contacts.map((row, index) => (
                <div
                  key={`${index}-${row.id ?? 'new'}`}
                  className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/70"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[11px] uppercase tracking-[0.18em] text-slate-500">
                        Contact row {index + 1}
                      </p>
                      {index === 0 ? <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Primary contact</p> : null}
                    </div>
                    {form.contacts.length > 1 ? (
                      <button
                        type="button"
                        onClick={() => removeContactRow(index)}
                        className="text-xs font-semibold uppercase tracking-[0.16em] text-red-600 hover:text-red-500 dark:text-red-400 dark:hover:text-red-300"
                      >
                        Remove
                      </button>
                    ) : null}
                  </div>

                  <div className="mt-4 grid gap-4 md:grid-cols-3">
                    <Field label="Contact name">
                      <input
                        value={row.contact_name}
                        onChange={(event) => updateContactRow(index, { contact_name: event.target.value })}
                        className={INPUT_CLASS}
                      />
                    </Field>
                    <Field label="Email">
                      <input
                        type="email"
                        value={row.email}
                        onChange={(event) => updateContactRow(index, { email: event.target.value })}
                        className={INPUT_CLASS}
                      />
                    </Field>
                    <Field label="Phone">
                      <input
                        value={row.phone}
                        onChange={(event) => updateContactRow(index, { phone: event.target.value })}
                        className={INPUT_CLASS}
                      />
                    </Field>
                  </div>
                </div>
              ))}
            </div>
          </Section>
        </div>

        <aside className="xl:sticky xl:top-6 xl:self-start">
          <Section
            eyebrow="Actions"
            title="Save customer"
            description="Save and open the customer."
          >
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/60">
              <div>
                <p className="text-[11px] uppercase tracking-[0.18em] text-slate-500">Customer name</p>
                <p className="mt-1 text-sm font-medium text-slate-900 dark:text-white">
                  {form.name.trim() || 'Untitled customer'}
                </p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-[0.18em] text-slate-500">Contacts</p>
                <p className="mt-1 text-sm font-medium text-slate-900 dark:text-white">
                  {
                    form.contacts.filter(
                      (row) =>
                        row.contact_name.trim() ||
                        row.email.trim() ||
                        row.phone.trim(),
                    ).length
                  }{' '}
                  filled
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <Button type="submit" className="w-full" disabled={saving}>
                {saving ? 'Saving…' : isEdit ? 'Update customer' : 'Create customer'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="w-full"
                data-nav-href={isEdit && customerId ? `/customers/${customerId}` : '/customers'}
                onClick={() => router.push(isEdit && customerId ? `/customers/${customerId}` : '/customers')}
                disabled={saving}
              >
                Cancel
              </Button>
            </div>
          </Section>
        </aside>
      </form>
    </div>
  );
}
