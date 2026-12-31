'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  ArrowRight,
  BookmarkPlus,
  Check,
  ChevronDown,
  Download,
  Eye,
  FilePen,
  FilePenLine,
  Files,
  PackageCheck,
  Save,
  ScrollText,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { formatDateTime } from '@/lib/utils/formatters';

import FileInput from '@/components/ui/FileInput';
import { Button } from '@/components/ui/shadcn/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/shadcn/tooltip';
import Spinner from '@/components/ui/Spinner';
import SearchSelect from '@/components/ui/SearchSelect';
import Modal from '@/components/ui/Modal';
import { acceptedOptionId, QuotationSheet } from '@/components/sales/QuotationSheet';
import QuotationDocumentLinks from '@/components/sales/QuotationDocumentLinks';
import QuotationDocumentsModal from '@/components/sales/QuotationDocumentsModal';
import QuotationSerialModal from '@/components/sales/QuotationSerialModal';
import { salesAccess } from '@/lib/sales/access';
import { dateInputValue, quotationBaseFromDisplay, splitQuotationSerial } from '@/lib/sales/format';
import { downloadQuotationPdf, quotationPdfBlob } from '@/lib/sales/downloadQuotationPdf';
import { formatVatPercent } from '@/lib/accounting/vatRate';
import { useVatRate } from '@/lib/accounting/useVatRate';
import { applyQuotationTemplate, documentFromRecord, optionBlocks, optionTotal, plainText, quotationAutosaveKey, quotationFileName, quotationTemplateKey, readQuotationDocument, type QuotationDocument } from '@/lib/sales/quotationDocument';
import {
  useCreateJobFromSalesMutation,
  useCreateSalesQueryMutation,
  useReceivePurchaseOrderMutation,
  useForwardSalesToQuotationMutation,
  useGetCustomersQuery,
  useGetSalesmenQuery,
  useGetSalesQueryQuery,
  useGetSalesRevisionsQuery,
  useGetSalesWorkLogQuery,
  useGetQuotationDocumentsQuery,
  useCreateQuotationTemplateMutation,
  useGetQuotationTemplatesQuery,
  useLazyGetQuotationTemplateQuery,
  useReviseSalesQuotationMutation,
  useSetSalesClosureMutation,
  useUpdateSalesQueryMutation,
  type Customer,
} from '@/store/hooks';
import type { SalesAttachment, SalesRevision } from '@/store/api/endpoints/sales';

import { DateField } from '@/components/ui/DateField';
import { openOnDoubleClick, RowActions } from '@/components/ui/RowActions';
const INPUT_CLASS =
  'mt-1.5 w-full rounded-md border border-border bg-background px-4 py-3 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-60';
const LABEL_CLASS = 'text-xs font-semibold uppercase tracking-wide text-muted-foreground';

function IconAction({
  label,
  text,
  disabled,
  onClick,
  variant = 'outline',
  children,
}: {
  label: string;
  text?: string;
  disabled?: boolean;
  onClick: () => void;
  variant?: 'outline' | 'ghost' | 'default';
  children: ReactNode;
}) {
  const visible = text ?? label;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">
          <Button type="button" variant={variant} size="sm" className="h-8 gap-1.5 px-2.5" disabled={disabled} aria-label={label} onClick={onClick}>
            {children}
            <span className="text-xs font-medium">{visible}</span>
          </Button>
        </span>
      </TooltipTrigger>
      {visible === label ? null : <TooltipContent>{label}</TooltipContent>}
    </Tooltip>
  );
}

function revisionPrintedDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return value;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function revisionDate(revision: SalesRevision) {
  const printed = readQuotationDocument(revision.snapshot.quotationDocument)?.date;
  return revisionPrintedDate(printed || dateInputValue(revision.createdAt));
}

function revisionGrandTotal(revision: SalesRevision) {
  const document = readQuotationDocument(revision.snapshot.quotationDocument);
  const block = document ? optionBlocks(document)[0] : undefined;
  if (block) return optionTotal(block);
  const option = revision.snapshot.options[0];
  if (!option) return 0;
  return option.lines.reduce((sum, line) => sum + Number(line.lineTotal || 0), 0);
}

function revisionMoney(value: number) {
  return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function nextQuotationLabel(quotationNumber: string | null | undefined, quotationRevision: number) {
  const base = (quotationNumber ?? '').replace(/-R\d+$/, '');
  return `${base}-R${quotationRevision + 1}`;
}

async function whenRevisionReady(root: HTMLElement) {
  const start = Date.now();
  let last = '';
  let stable = 0;
  while (Date.now() - start < 2500) {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    const pages = [...root.querySelectorAll('.quotation-page')].map((page) => page.textContent?.length ?? 0).join(',');
    const imagesReady = [...root.querySelectorAll('img')].every((img) => img.complete);
    if (pages && pages === last && imagesReady) {
      stable += 1;
      if (stable >= 2) return;
    } else {
      stable = 0;
      last = pages;
    }
  }
}

function SalesWorkLogDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const workLogQuery = useGetSalesWorkLogQuery(id);
  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Working log"
      description="Newest first. Older records stay empty until someone works on them."
      actions={
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
      }
    >
      {workLogQuery.isLoading ? (
        <div className="flex h-24 items-center justify-center">
          <Spinner size="lg" />
        </div>
      ) : workLogQuery.isError ? (
        <p className="text-sm text-muted-foreground">The working log could not be loaded.</p>
      ) : (workLogQuery.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">No work has been recorded yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {(workLogQuery.data ?? []).map((entry) => (
            <li key={entry.id} className="border-b border-border pb-3 text-sm last:border-0">
              <p className="font-medium text-foreground">{entry.label}</p>
              <p className="text-muted-foreground">
                {entry.actor.name} · {formatDateTime(entry.createdAt)}
              </p>
              {entry.detail ? <p className="text-muted-foreground">{entry.detail}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function fileCountLabel(count: number) {
  if (count === 0) return 'No files';
  if (count === 1) return '1 file';
  return `${count} files`;
}

function AttachmentFiles({ files, pending = [] }: { files: SalesAttachment[]; pending?: string[] }) {
  const count = files.length + pending.length;
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-muted-foreground">{fileCountLabel(count)}</p>
      {files.map((file) => (
        <div key={file.id} className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
          <span className="min-w-0 truncate text-sm">{file.fileName}</span>
          <a
            href={`/api/sales/attachments/${file.id}/download`}
            download={file.fileName}
            aria-label={`Download ${file.fileName}`}
            title="Download"
            className="inline-flex shrink-0 cursor-pointer items-center text-primary"
          >
            <Download className="size-4" />
          </a>
        </div>
      ))}
      {pending.map((name, index) => (
        <div key={`${name}-${index}`} className="flex items-center justify-between gap-3 rounded-md border border-dashed border-border px-3 py-2">
          <span className="min-w-0 truncate text-sm">{name}</span>
          <span className="shrink-0 text-[11px] text-muted-foreground">Not saved</span>
        </div>
      ))}
    </div>
  );
}

function apiError(error: unknown): string {
  if (error && typeof error === 'object' && 'data' in error) {
    const data = (error as { data?: { error?: string } }).data;
    if (data?.error) return data.error;
  }
  return 'Something went wrong';
}

function Section({
  eyebrow,
  title,
  description,
  children,
  allowSticky = false,
  collapsible = false,
  defaultOpen = false,
  hideDescriptionWhenCollapsed = false,
}: {
  eyebrow: string;
  title: React.ReactNode;
  description?: string;
  children: React.ReactNode;
  allowSticky?: boolean;
  collapsible?: boolean;
  defaultOpen?: boolean;
  hideDescriptionWhenCollapsed?: boolean;
}) {
  const startsOpen = !collapsible || defaultOpen;
  const [open, setOpen] = useState(startsOpen);
  const [revealed, setRevealed] = useState(startsOpen);
  const clip = !allowSticky || !open || !revealed;
  const heading = (
    <>
      <span className="block text-xs font-medium uppercase tracking-wide text-muted-foreground">{eyebrow}</span>
      <span className="mt-1 block text-lg font-semibold text-foreground">{title}</span>
      {description && !(hideDescriptionWhenCollapsed && !open) ? <span className="mt-1 block text-sm font-normal text-muted-foreground">{description}</span> : null}
      {collapsible && !open ? <span className="mt-1 block text-xs font-normal text-muted-foreground">Click to expand</span> : null}
    </>
  );

  return (
    <section className={`${clip ? 'overflow-hidden' : 'overflow-visible'} rounded-lg border border-border bg-card shadow-sm`}>
      {collapsible ? (
        <button
          type="button"
          className={`flex w-full items-start justify-between gap-3 bg-muted/30 px-4 py-4 text-left sm:px-5 ${open ? 'border-b border-border' : ''}`}
          aria-expanded={open}
          onClick={() => {
            setRevealed(false);
            setOpen((current) => !current);
          }}
        >
          <span className="min-w-0">{heading}</span>
          <ChevronDown className={`mt-1 size-4 shrink-0 text-muted-foreground transition-transform duration-300 ease-out ${open ? 'rotate-180' : ''}`} />
        </button>
      ) : (
        <div className="border-b border-border bg-muted/30 px-4 py-4 sm:px-5">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{eyebrow}</p>
          <h2 className="mt-1 text-lg font-semibold text-foreground">{title}</h2>
          {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
        </div>
      )}
      <div
        className={`grid transition-[grid-template-rows] duration-300 ease-out ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
        onTransitionEnd={(event) => {
          if (event.propertyName !== 'grid-template-rows' || event.target !== event.currentTarget) return;
          setRevealed(open);
        }}
      >
        <div className={`min-w-0 ${clip ? 'min-h-0 overflow-hidden' : 'overflow-visible'}`} inert={collapsible && !open ? true : undefined}>
          <div className="space-y-4 p-4 sm:p-5">{children}</div>
        </div>
      </div>
    </section>
  );
}

function CarriedQuotationDocuments({
  files,
}: {
  files: React.ComponentProps<typeof QuotationDocumentLinks>['files'];
}) {
  const [open, setOpen] = useState(false);
  const hasFiles = files.length > 0;
  const note = !hasFiles
    ? 'No quotation documents'
    : open
      ? 'Latest file of each type, carried from the quotation.'
      : 'Click to expand';
  return (
    <div className="rounded-xl border border-border bg-accent">
      <button
        type="button"
        className={`flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left ${hasFiles ? '' : 'cursor-default'}`}
        aria-expanded={hasFiles ? open : undefined}
        onClick={() => {
          if (hasFiles) setOpen((current) => !current);
        }}
      >
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-foreground">Quotation documents</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{note}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <span className="inline-flex min-w-6 items-center justify-center rounded-full border border-border bg-card px-2 py-0.5 text-xs font-semibold tabular-nums text-foreground">
            {files.length}
          </span>
          <span className="rounded-full border border-border bg-card px-2.5 py-1 text-[11px] font-medium uppercase tracking-wide text-foreground">
            From quotation
          </span>
        </span>
      </button>
      {open && hasFiles ? (
        <div className="px-4 pb-3.5">
          <QuotationDocumentLinks files={files} />
        </div>
      ) : null}
    </div>
  );
}

export default function SalesRecordForm({ section }: { section: 'query' | 'quotation' | 'purchaseOrder' }) {
  const router = useRouter();
  const params = useSearchParams();
  const id = params.get('id');
  const { data: session } = useSession();
  const access = salesAccess({
    isSuperAdmin: session?.user?.isSuperAdmin,
    permissions: session?.user?.permissions,
  });
  const recordQuery = useGetSalesQueryQuery(id ?? '', { skip: !id });
  const record = recordQuery.data;
  const revisionsQuery = useGetSalesRevisionsQuery(id ?? '', {
    skip: !id || section !== 'quotation' || !record || record.revisions.length === 0,
  });
  const quotationDocumentsQuery = useGetQuotationDocumentsQuery(id ?? '', {
    skip: !id || section !== 'purchaseOrder',
  });
  const customersQuery = useGetCustomersQuery();
  const salesmenQuery = useGetSalesmenQuery();
  const [createQuery, createState] = useCreateSalesQueryMutation();
  const [updateQuery, updateState] = useUpdateSalesQueryMutation();
  const [forwardQuotation, forwardQuotationState] = useForwardSalesToQuotationMutation();
  const [revise, reviseState] = useReviseSalesQuotationMutation();
  const [createTemplate, createTemplateState] = useCreateQuotationTemplateMutation();
  const [loadTemplate] = useLazyGetQuotationTemplateQuery();
  const templatesQuery = useGetQuotationTemplatesQuery(undefined, { skip: section !== 'quotation' });
  const [receivePurchaseOrder, receivePurchaseOrderState] = useReceivePurchaseOrderMutation();
  const [setClosure, closureState] = useSetSalesClosureMutation();
  const [createJob, createJobState] = useCreateJobFromSalesMutation();

  const [queryNumber, setQueryNumber] = useState('');
  /** The customer page opens a new query with its customer picked. */
  const [customerId, setCustomerId] = useState(id ? '' : params.get('customerId') ?? '');
  const [newCustomer, setNewCustomer] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [projectLocation, setProjectLocation] = useState('');
  const [projectDescription, setProjectDescription] = useState('');
  const [projectScope, setProjectScope] = useState('');
  const [salesmanId, setSalesmanId] = useState('');
  const [extraNotes, setExtraNotes] = useState('');
  const [startDate, setStartDate] = useState('');
  const [acceptedIndex, setAcceptedIndex] = useState<number | null>(null);
  const acceptedForRecord = useRef<string | null>(null);
  const [serialOpen, setSerialOpen] = useState(false);
  const [reviseOpen, setReviseOpen] = useState(false);
  const [templateAskOpen, setTemplateAskOpen] = useState(false);
  const [templateNameOpen, setTemplateNameOpen] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [templateSnapshot, setTemplateSnapshot] = useState<string | null>(null);
  const [applyingTemplate, setApplyingTemplate] = useState(false);
  const [sheetVisible, setSheetVisible] = useState(true);
  const [reviseFrom, setReviseFrom] = useState<SalesRevision | null>(null);
  const [branchEpoch, setBranchEpoch] = useState(0);
  const [poDate, setPoDate] = useState('');
  const [poValue, setPoValue] = useState('');
  const [customerLpoNumber, setCustomerLpoNumber] = useState('');
  const [budgetDetails, setBudgetDetails] = useState('');
  const [purchaseOrderNotes, setPurchaseOrderNotes] = useState('');
  const [viewChoice, setViewChoice] = useState<SalesRevision | null>(null);
  const [documentRevision, setDocumentRevision] = useState<SalesRevision | null>(null);
  const [pdfRevision, setPdfRevision] = useState<SalesRevision | null>(null);
  const [pdfReadyUrl, setPdfReadyUrl] = useState<string | null>(null);
  const [portalReady, setPortalReady] = useState(false);
  const [quotationDocument, setQuotationDocument] = useState<QuotationDocument | null>(null);
  const [quotationSaveState, setQuotationSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  /** Why the last quotation save was refused, shown above the sheet until it saves. */
  const [quotationSaveError, setQuotationSaveError] = useState('');
  const [pdfBusy, setPdfBusy] = useState(false);
  const quotationDirty = useRef(false);
  const quotationReady = useRef(false);
  const savedQuotationKey = useRef('');
  const saveGeneration = useRef(0);
  const pauseQuotationSave = useRef(false);
  const quotationSaveFlight = useRef<Promise<void> | null>(null);
  const branchRevisionId = useRef<string | null>(null);
  const branchFlight = useRef<Promise<void> | null>(null);
  const quotationLatest = useRef({ startDate: '', document: null as QuotationDocument | null });
  const sheetRef = useRef<HTMLDivElement>(null);
  const pdfRootRef = useRef<HTMLDivElement>(null);
  const pdfRun = useRef(0);
  const [closure, setClosureValue] = useState<'LOST' | 'CANCELLED'>('LOST');
  const [closureReason, setClosureReason] = useState('');
  const [clientFiles, setClientFiles] = useState<File[]>([]);
  const [poFile, setPoFile] = useState<File | null>(null);
  const [jobOpen, setJobOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [assigneeId, setAssigneeId] = useState('');
  const [logOpen, setLogOpen] = useState(false);
  const [documentsOpen, setDocumentsOpen] = useState(false);
  const [jobSaving, setJobSaving] = useState(false);
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [tradeLicenseNumber, setTradeLicenseNumber] = useState('');
  const [tradeLicenseAuthority, setTradeLicenseAuthority] = useState('');
  const [tradeLicenseExpiry, setTradeLicenseExpiry] = useState('');
  const [trnNumber, setTrnNumber] = useState('');

  const { hundredths: vatHundredths } = useVatRate();
  const vatRateLabel = vatHundredths == null ? null : formatVatPercent(vatHundredths);

  useEffect(() => {
    if (!record) return;
    setNewCustomer(false);
    setQueryNumber(record.queryNumber);
    setCustomerId(record.customerId);
    setProjectLocation(record.projectLocation);
    setProjectDescription(record.projectDescription);
    setProjectScope(record.projectScope);
    setSalesmanId(record.salesmanId);
    setExtraNotes(record.extraNotes ?? '');
    const accepted = record.options.findIndex((option) => option.isAccepted);
    if (accepted >= 0) setAcceptedIndex(accepted);
    else if (acceptedForRecord.current !== record.id) setAcceptedIndex(null);
    acceptedForRecord.current = record.id;
    setPoDate(dateInputValue(record.poDate));
    setPoValue(record.poValue != null ? String(record.poValue) : '');
    setCustomerLpoNumber(record.customerLpoNumber ?? '');
    setBudgetDetails(record.budgetDetails ?? '');
    setPurchaseOrderNotes(record.purchaseOrderNotes ?? '');
  }, [record]);

  useEffect(() => {
    if (!record || quotationDirty.current) return;
    if (!readQuotationDocument(record.quotationDocument) && vatRateLabel == null) return;
    const nextDate = dateInputValue(record.startDate);
    const nextDocument = documentFromRecord(record, vatRateLabel);
    const nextKey = quotationAutosaveKey(nextDate, nextDocument);
    const currentKey = quotationAutosaveKey(quotationLatest.current.startDate, quotationLatest.current.document);
    if (nextKey !== currentKey) {
      savedQuotationKey.current = nextKey;
      quotationReady.current = true;
      quotationDirty.current = false;
      setStartDate(nextDate);
      setQuotationDocument(nextDocument);
    }
  }, [record, vatRateLabel]);

  useEffect(() => {
    if (id || salesmanId || !session?.user?.id) return;
    const mine = (salesmenQuery.data ?? []).find((person) => person.id === session.user.id);
    if (mine) setSalesmanId(mine.id);
  }, [id, salesmanId, salesmenQuery.data, session?.user?.id]);

  const customerItems = useMemo(
    () =>
      ((customersQuery.data ?? []) as Customer[]).map((customer) => ({
        id: customer.id,
        label: customer.phone ? `${customer.name} · ${customer.phone}` : customer.name,
      })),
    [customersQuery.data],
  );
  const salesmanItems = useMemo(
    () =>
      (salesmenQuery.data ?? []).map((person) => ({
        id: person.id,
        label: person.name || person.email,
        searchText: person.email,
      })),
    [salesmenQuery.data],
  );
  const templateItems = useMemo(
    () => (templatesQuery.data ?? []).map((template) => ({ id: template.id, label: template.name })),
    [templatesQuery.data],
  );
  const matchedTemplateId = useMemo(() => {
    if (!quotationDocument || !templatesQuery.data) return '';
    const key = quotationTemplateKey(quotationDocument);
    return templatesQuery.data.find((template) => template.key === key)?.id ?? '';
  }, [quotationDocument, templatesQuery.data]);
  const templateUnchanged = useMemo(() => {
    if (!quotationDocument) return false;
    if (matchedTemplateId) return true;
    return Boolean(templateSnapshot) && quotationTemplateKey(quotationDocument) === templateSnapshot;
  }, [quotationDocument, matchedTemplateId, templateSnapshot]);

  useEffect(() => {
    if (section !== 'quotation' || !templatesQuery.data || templatesQuery.isFetching) return;
    setSelectedTemplateId(matchedTemplateId);
  }, [section, templatesQuery.data, templatesQuery.isFetching, matchedTemplateId]);

  const lockedQuery = Boolean(record && record.stage !== 'QUERY');
  const quotationEditable = record?.stage === 'QUOTATION' && record.closure === 'OPEN' && access.quotationManage;
  quotationLatest.current = { startDate, document: quotationDocument };

  useEffect(() => {
    if (section !== 'quotation' || !quotationEditable || !id || !quotationDocument) return;
    const key = quotationAutosaveKey(startDate, quotationDocument);
    if (!quotationReady.current) {
      savedQuotationKey.current = key;
      quotationReady.current = true;
      quotationDirty.current = false;
      return;
    }
    if (key === savedQuotationKey.current) {
      quotationDirty.current = false;
      setQuotationSaveState((current) => (current === 'saving' || current === 'error' ? 'saved' : current));
      return;
    }
    quotationDirty.current = true;
    const timer = window.setTimeout(() => {
      if (pauseQuotationSave.current) return;
      const generation = ++saveGeneration.current;
      const payload = quotationLatest.current;
      if (!payload.document) return;
      const payloadKey = quotationAutosaveKey(payload.startDate, payload.document);
      setQuotationSaveState('saving');
      const finish = () => {
        if (saveGeneration.current !== generation) return;
        savedQuotationKey.current = payloadKey;
        const currentKey = quotationAutosaveKey(
          quotationLatest.current.startDate,
          quotationLatest.current.document,
        );
        if (currentKey === payloadKey) {
          quotationDirty.current = false;
          setQuotationSaveState('saved');
        }
      };
      const fail = (error: unknown) => {
        if (saveGeneration.current !== generation) return;
        setQuotationSaveState('error');
        setQuotationSaveError(apiError(error));
        // One toast that is replaced, as every pause in typing saves again.
        toast.error(apiError(error), { id: 'quotation-save' });
      };
      const flight = (async () => {
        if (branchFlight.current) await branchFlight.current.catch(() => undefined);
        const fromRevisionId = branchRevisionId.current;
        if (fromRevisionId) {
          branchRevisionId.current = null;
          const request = revise({
            id,
            fromRevisionId,
            quotationDocument: payload.document ?? undefined,
            startDate: payload.startDate || null,
          })
            .unwrap()
            .then(() => undefined);
          branchFlight.current = request;
          try {
            await request;
            finish();
          } catch (error) {
            branchRevisionId.current = fromRevisionId;
            fail(error);
          } finally {
            if (branchFlight.current === request) branchFlight.current = null;
          }
          return;
        }
        try {
          await updateQuery({ id, body: { startDate: payload.startDate, quotationDocument: payload.document } }).unwrap();
          finish();
        } catch (error) {
          fail(error);
        }
      })();
      quotationSaveFlight.current = flight;
      void flight.finally(() => {
        if (quotationSaveFlight.current === flight) quotationSaveFlight.current = null;
      });
    }, 700);
    return () => window.clearTimeout(timer);
  }, [id, quotationDocument, quotationEditable, revise, section, startDate, updateQuery]);
  const purchaseOrderEditable = record?.stage === 'PURCHASE_ORDER' && record.closure === 'OPEN' && access.purchaseOrdersManage;
  const currency = record?.currencyCode ?? '';
  const quotationLabel = record?.quotationNumber || record?.queryNumber || 'New query';
  const queryOpen = !record || (record.stage === 'QUERY' && record.closure === 'OPEN');

  async function uploadFiles(recordId: string, files: File[], kind: 'CLIENT' | 'PO') {
    for (const file of files) {
      const body = new FormData();
      body.set('file', file);
      body.set('kind', kind);
      const response = await fetch(`/api/sales/queries/${recordId}/attachments`, { method: 'POST', body });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error || 'File upload failed');
    }
  }

  function quotationBody() {
    return { startDate, quotationDocument };
  }

  async function settleQuotationSave() {
    pauseQuotationSave.current = true;
    const pending = quotationSaveFlight.current;
    if (pending) await pending.catch(() => undefined);
  }

  async function openQuotationPdf(copy: 'quotation' | 'po') {
    if (!id || !quotationDocument || !sheetRef.current || pdfBusy) return;
    setPdfBusy(true);
    try {
      // Saved first: a quotation that cannot be saved, such as one priced below a minimum, gives no PDF.
      if (copy === 'quotation' && quotationEditable) await updateQuery({ id, body: quotationBody() }).unwrap();
      if (!sheetRef.current) return;
      const result = await downloadQuotationPdf(sheetRef.current, quotationFileName(quotationDocument, record?.quotationNumber || ''));
      if (result === 'cancelled') return;
      toast.success('PDF downloaded');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : apiError(error));
      return;
    } finally {
      setPdfBusy(false);
    }
    try {
      if (copy === 'po' && purchaseOrderEditable) {
        await updateQuery({
          id,
          body: {
            budgetDetails,
            purchaseOrderNotes,
            poDate: poDate || null,
            poValue: poValue === '' ? null : Number(poValue),
            customerLpoNumber,
          },
        }).unwrap();
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : apiError(error));
    }
  }

  function openRevisionPdf(revision: SalesRevision) {
    if (pdfRevision) return;
    const savedDocument = readQuotationDocument(revision.snapshot.quotationDocument);
    if (!savedDocument) {
      toast.error('This version has no saved document');
      return;
    }
    if (pdfReadyUrl) {
      URL.revokeObjectURL(pdfReadyUrl);
      setPdfReadyUrl(null);
    }
    setViewChoice(null);
    setPdfRevision(revision);
  }

  function openPreparedPdf() {
    if (!pdfReadyUrl) return;
    const tab = window.open(pdfReadyUrl, '_blank');
    if (!tab) {
      toast.error('Allow pop-ups to view the PDF');
      return;
    }
    const url = pdfReadyUrl;
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    setPdfReadyUrl(null);
  }

  useEffect(() => setPortalReady(true), []);

  useEffect(() => {
    if (!documentRevision) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setDocumentRevision(null);
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [documentRevision]);

  useEffect(() => {
    if (!pdfRevision && !pdfReadyUrl) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [pdfRevision, pdfReadyUrl]);

  useEffect(() => {
    if (!pdfRevision) return;
    const run = ++pdfRun.current;
    void (async () => {
      try {
        let root = pdfRootRef.current;
        const start = Date.now();
        while (!root && Date.now() - start < 1000) {
          await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
          root = pdfRootRef.current;
        }
        if (pdfRun.current !== run) return;
        if (!root) throw new Error('The quotation page is not ready');
        await whenRevisionReady(root);
        if (pdfRun.current !== run) return;
        const blob = await quotationPdfBlob(root);
        if (pdfRun.current !== run) return;
        const url = URL.createObjectURL(blob);
        const tab = window.open(url, '_blank');
        if (tab && !tab.closed) {
          window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        } else {
          setPdfReadyUrl(url);
        }
      } catch (error) {
        if (pdfRun.current === run) toast.error(error instanceof Error ? error.message : 'Could not open the PDF');
      } finally {
        if (pdfRun.current === run) setPdfRevision(null);
      }
    })();
  }, [pdfRevision]);

  async function onSaveTemplate() {
    const document = quotationLatest.current.document;
    const name = templateName.trim();
    if (!document || !name || createTemplateState.isLoading) return;
    try {
      const saved = await createTemplate({ name, document }).unwrap();
      setSelectedTemplateId(saved.id);
      setTemplateSnapshot(quotationTemplateKey(document));
      toast.success('Template saved');
      setTemplateNameOpen(false);
      setTemplateName('');
    } catch (error) {
      toast.error(apiError(error));
    }
  }

  async function onSelectTemplate(templateId: string) {
    const current = quotationLatest.current.document;
    if (!templateId || !current || applyingTemplate) return;
    setApplyingTemplate(true);
    setSheetVisible(false);
    try {
      const template = await loadTemplate(templateId).unwrap();
      const next = applyQuotationTemplate(current, template.document);
      await new Promise((resolve) => window.setTimeout(resolve, 180));
      setBranchEpoch((value) => value + 1);
      setQuotationDocument(next);
      setSelectedTemplateId(templateId);
      setTemplateSnapshot(quotationTemplateKey(next));
      await new Promise((resolve) => window.setTimeout(resolve, 40));
      setSheetVisible(true);
    } catch (error) {
      setSheetVisible(true);
      toast.error(apiError(error));
    } finally {
      setApplyingTemplate(false);
    }
  }

  async function onRevise() {
    if (!id || !quotationDocument || reviseState.isLoading) return;
    try {
      branchRevisionId.current = null;
      await updateQuery({ id, body: quotationBody() }).unwrap();
      await revise({ id }).unwrap();
      toast.success('Revision issued');
      setReviseOpen(false);
      router.push('/sales/quotations');
    } catch (error) {
      toast.error(apiError(error));
    }
  }

  async function onReviseFrom(revision: SalesRevision) {
    if (!id) return;
    const document = readQuotationDocument(revision.snapshot.quotationDocument);
    if (!document) {
      toast.error('That version has no quotation document');
      return;
    }
    try {
      pauseQuotationSave.current = true;
      await settleQuotationSave();
      if (quotationDirty.current && quotationLatest.current.document) {
        await updateQuery({ id, body: quotationBody() }).unwrap();
      }
      quotationDirty.current = true;
      branchRevisionId.current = revision.id;
      setBranchEpoch((value) => value + 1);
      setStartDate(dateInputValue(revision.snapshot.startDate));
      setQuotationDocument(document);
      setReviseFrom(null);
      requestAnimationFrame(() => sheetRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    } catch (error) {
      branchRevisionId.current = null;
      toast.error(apiError(error));
    } finally {
      pauseQuotationSave.current = false;
    }
  }

  async function onReceivePurchaseOrder() {
    if (!id || !quotationDocument) return;
    const optionCount = optionBlocks(quotationDocument).length;
    if (optionCount > 1 && acceptedIndex == null) {
      toast.error('Choose the accepted option');
      return;
    }
    try {
      await settleQuotationSave();
      const saved = await updateQuery({ id, body: quotationBody() }).unwrap();
      const chosen = acceptedOptionId(saved.options, optionCount > 1 ? acceptedIndex ?? 0 : 0);
      await receivePurchaseOrder({
        id,
        body: { acceptedOptionId: chosen },
      }).unwrap();
      if (access.purchaseOrdersView) {
        toast.success('Purchase order received');
        router.push(`/sales/purchase-orders/form?id=${id}`);
      } else {
        toast.success('Purchase order received. You do not have access to open purchase orders.');
        router.push('/sales/quotations');
      }
    } catch (error) {
      pauseQuotationSave.current = false;
      toast.error(apiError(error));
    }
  }

  function customerReady(): boolean {
    if (newCustomer) {
      if (!customerName.trim() || !customerPhone.trim()) {
        toast.error('Enter the new customer name and phone. Phone is required so the same name can be a different customer.');
        return false;
      }
      return true;
    }
    if (!customerId) {
      toast.error('Choose a customer, or add one who is not in the directory.');
      return false;
    }
    return true;
  }

  async function saveQuery() {
    const body = {
      customerId: newCustomer ? null : customerId,
      newCustomer: newCustomer ? { name: customerName, phone: customerPhone, contactPerson } : null,
      projectLocation,
      projectDescription,
      projectScope,
      salesmanId,
      extraNotes,
    };
    if (id) {
      return updateQuery({
        id,
        body: {
          projectLocation,
          projectDescription,
          projectScope,
          salesmanId,
          extraNotes,
          customerId: newCustomer ? null : customerId,
          newCustomer: newCustomer ? { name: customerName, phone: customerPhone, contactPerson } : null,
        },
      }).unwrap();
    }
    return createQuery(body).unwrap();
  }

  async function onSaveQuery() {
    if (!customerReady()) return;
    try {
      const saved = await saveQuery();
      if (clientFiles.length) await uploadFiles(saved.id, clientFiles, 'CLIENT');
      setClientFiles([]);
      toast.success('Query saved');
      router.push('/sales/queries');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : apiError(error));
    }
  }

  function projectReady(): boolean {
    if (!customerReady()) return false;
    if (!salesmanId) {
      toast.error('Choose a salesman');
      return false;
    }
    if (!projectLocation.trim() || !projectDescription.trim() || !projectScope.trim()) {
      toast.error('Location, description, and scope are required');
      return false;
    }
    return true;
  }

  function openForward() {
    if (!projectReady()) return;
    setAssigneeId('');
    setAssignOpen(true);
  }

  async function onForwardQuotation() {
    if (!projectReady()) return;
    if (!assigneeId) {
      toast.error('Choose who this quotation is assigned to');
      return;
    }
    try {
      const saved = await saveQuery();
      const targetId = saved?.id ?? id;
      if (!targetId) return;
      if (clientFiles.length) await uploadFiles(targetId, clientFiles, 'CLIENT');
      await forwardQuotation({ id: targetId, assigneeId }).unwrap();
      setAssignOpen(false);
      if (access.quotationView) {
        toast.success('Forwarded to quotation');
        router.push(`/sales/quotations/form?id=${targetId}`);
      } else {
        toast.success('Forwarded to quotation. You do not have access to open quotations.');
        router.push('/sales/queries');
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : apiError(error));
    }
  }

  async function persistPurchaseOrder() {
    if (!id) return;
    await updateQuery({
      id,
      body: {
        budgetDetails,
        purchaseOrderNotes,
        poDate: poDate || null,
        poValue: poValue === '' ? null : Number(poValue),
        customerLpoNumber,
      },
    }).unwrap();
    if (poFile) {
      await uploadFiles(id, [poFile], 'PO');
      setPoFile(null);
    }
  }

  async function onSavePurchaseOrder() {
    if (!id) return;
    try {
      await persistPurchaseOrder();
      toast.success('Purchase order saved');
      router.push('/sales/purchase-orders');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : apiError(error));
    }
  }

  async function onClosure(next: 'OPEN' | 'LOST' | 'CANCELLED' | 'REJECTED') {
    if (!id) return;
    try {
      await setClosure({ id, closure: next, reason: closureReason }).unwrap();
      toast.success(next === 'OPEN' ? 'Reopened' : next === 'REJECTED' ? 'Query rejected' : 'Status updated');
      if (next === 'REJECTED') router.push('/sales/queries');
    } catch (error) {
      toast.error(apiError(error));
    }
  }

  function openCreateJob() {
    const customer = record?.customer;
    setEmail(customer?.email?.trim() ?? '');
    setAddress(customer?.address?.trim() ?? '');
    setTradeLicenseNumber(customer?.tradeLicenseNumber?.trim() ?? '');
    setTradeLicenseAuthority(customer?.tradeLicenseAuthority?.trim() ?? '');
    setTradeLicenseExpiry(dateInputValue(customer?.tradeLicenseExpiry));
    setTrnNumber(customer?.trnNumber?.trim() ?? '');
    setJobOpen(true);
  }

  async function onCreateJob() {
    if (!id || jobSaving) return;
    const value = Number(poValue);
    if (!poDate || !Number.isFinite(value) || value <= 0) {
      toast.error('Enter the PO date and a PO value greater than zero');
      return;
    }
    setJobSaving(true);
    try {
      await persistPurchaseOrder();
      const created = await createJob({
        id,
        body: {
          poDate,
          poValue: value,
          email,
          address,
          tradeLicenseNumber,
          tradeLicenseAuthority,
          tradeLicenseExpiry,
          trnNumber,
        },
      }).unwrap();
      toast.success('Job created');
      setJobOpen(false);
      if (created.job?.id) router.push(`/customers/jobs/${created.job.id}`);
      else router.push('/sales/purchase-orders');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : apiError(error));
    } finally {
      setJobSaving(false);
    }
  }

  const busy =
    createState.isLoading ||
    updateState.isLoading ||
    forwardQuotationState.isLoading ||
    reviseState.isLoading ||
    receivePurchaseOrderState.isLoading ||
    closureState.isLoading ||
    createJobState.isLoading;
  const headerStatus = pdfBusy
    ? 'Preparing PDF…'
    : forwardQuotationState.isLoading
      ? 'Forwarding…'
      : reviseState.isLoading
        ? 'Revising…'
        : receivePurchaseOrderState.isLoading
          ? 'Receiving PO…'
          : quotationSaveState === 'saving' || updateState.isLoading || createState.isLoading || closureState.isLoading || createJobState.isLoading
            ? 'Saving…'
            : null;

  if (id && recordQuery.isError) {
    return <p className="text-sm text-muted-foreground">This record is not available.</p>;
  }

  if ((id && recordQuery.isLoading) || (!id && (customersQuery.isLoading || salesmenQuery.isLoading))) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="flex w-full min-w-0 flex-col gap-5">
      <header className="flex w-full min-w-0 flex-col gap-4 border-b border-border pb-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Sales</p>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            {section === 'query' ? 'Query' : section === 'quotation' ? 'Quotation' : 'Purchase order'}
          </h1>
          <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
            {quotationLabel}
            {record ? ` · ${record.displayCustomerName}` : ''}
          </p>
          {section !== 'query' && record ? (
            <p className="text-sm text-muted-foreground">
              {record.assignedTo ? `Assigned to ${record.assignedTo.name}` : 'Not assigned'}
            </p>
          ) : null}
        </div>
        <TooltipProvider delayDuration={300}>
        <div className="flex flex-wrap items-center gap-2">
          {headerStatus ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Spinner size="sm" />
              {headerStatus}
            </span>
          ) : null}
          <IconAction label="Cancel" variant="ghost" onClick={() => router.back()}>
            <X className="size-4" />
          </IconAction>
          {id ? (
            <IconAction label="Working log" text="Log" onClick={() => setLogOpen(true)}>
              <ScrollText className="size-4" />
            </IconAction>
          ) : null}
          {section === 'quotation' && record ? (
            <IconAction label="Documents" text="Files" onClick={() => setDocumentsOpen(true)}>
              <Files className="size-4" />
            </IconAction>
          ) : null}
          {section === 'query' && queryOpen && access.queryManage ? (
            <>
              <IconAction label="Save" variant="outline" disabled={busy} onClick={() => void onSaveQuery()}>
                <Save className="size-4" />
              </IconAction>
              <IconAction label="Forward to quotation" text="Forward" variant="outline" disabled={busy} onClick={openForward}>
                <ArrowRight className="size-4" />
              </IconAction>
            </>
          ) : null}
          {section === 'quotation' && quotationEditable ? (
            <>
              <div className="w-56">
                <SearchSelect
                  items={templateItems}
                  value={selectedTemplateId}
                  onChange={(templateId) => void onSelectTemplate(templateId)}
                  placeholder="Select template"
                  openOnFocus
                  browseAllOnOpen
                  minCharactersToSearch={0}
                  dropdownInPortal
                  loading={templatesQuery.isFetching || applyingTemplate}
                  disabled={!quotationDocument || applyingTemplate}
                  inputProps={{ className: 'h-8 rounded-md px-3 py-1 text-sm', 'aria-label': 'Select template' }}
                  renderItem={(item) => (
                    <span className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate">{item.label}</span>
                      {item.id === selectedTemplateId ? <Check className="size-4 shrink-0" aria-label="Selected" /> : null}
                    </span>
                  )}
                />
              </div>
              <IconAction
                label={templateUnchanged ? 'No changes from this template' : 'Save as Quotation Template'}
                text="Template"
                disabled={!quotationDocument || templateUnchanged}
                onClick={() => setTemplateAskOpen(true)}
              >
                <BookmarkPlus className="size-4" />
              </IconAction>
              {quotationSaveState === 'error' ? <span className="self-center text-xs text-destructive">Not saved</span> : null}
              <IconAction label="Revise" disabled={busy || !quotationDocument} onClick={() => setReviseOpen(true)}>
                <FilePenLine className="size-4" />
              </IconAction>
              <IconAction label="Download PDF" text="PDF" disabled={busy || pdfBusy || !quotationDocument} onClick={() => void openQuotationPdf('quotation')}>
                <Download className="size-4" />
              </IconAction>
              <IconAction label="PO Received" text="PO received" variant="outline" disabled={busy} onClick={() => void onReceivePurchaseOrder()}>
                <PackageCheck className="size-4" />
              </IconAction>
            </>
          ) : null}
          {section === 'purchaseOrder' && record ? (
            <IconAction label="Download PDF" text="PDF" disabled={busy || pdfBusy} onClick={() => void openQuotationPdf('po')}>
              <Download className="size-4" />
            </IconAction>
          ) : null}
          {section === 'purchaseOrder' && purchaseOrderEditable ? (
            <IconAction label="Save" variant="default" disabled={busy} onClick={() => void onSavePurchaseOrder()}>
              <Save className="size-4" />
            </IconAction>
          ) : null}
        </div>
        </TooltipProvider>
      </header>

      <Section
        eyebrow="Query"
        title="Project"
        description="The query number is assigned when you save. Forwarding assigns a separate quotation number."
        collapsible={section !== 'query'}
        hideDescriptionWhenCollapsed
      >
        <div className="grid gap-4 md:grid-cols-2">
          <label className={LABEL_CLASS}>
            Query number
            <input value={id ? queryNumber : 'Assigned when you save'} disabled className={INPUT_CLASS} />
          </label>
          <div>
            <p className={LABEL_CLASS}>Salesman</p>
            <SearchSelect
              items={salesmanItems}
              value={salesmanId}
              onChange={setSalesmanId}
              placeholder="Search salesman…"
              disabled={lockedQuery}
              openOnFocus
              minCharactersToSearch={0}
              inputProps={{ className: INPUT_CLASS }}
            />
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <p className={LABEL_CLASS}>Customer</p>
            {newCustomer ? (
              <div className="mt-1.5 space-y-3">
                <label className={LABEL_CLASS}>
                  Customer name
                  <input value={customerName} onChange={(event) => setCustomerName(event.target.value)} maxLength={100} disabled={lockedQuery} className={INPUT_CLASS} />
                </label>
                <label className={LABEL_CLASS}>
                  Phone
                  <input value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} maxLength={30} disabled={lockedQuery} className={INPUT_CLASS} />
                </label>
                <label className={LABEL_CLASS}>
                  Contact person
                  <input value={contactPerson} onChange={(event) => setContactPerson(event.target.value)} maxLength={100} disabled={lockedQuery} className={INPUT_CLASS} />
                </label>
              </div>
            ) : (
              <SearchSelect
                items={customerItems}
                value={customerId}
                onChange={setCustomerId}
                placeholder="Search customers…"
                disabled={lockedQuery}
                openOnFocus
                minCharactersToSearch={0}
                inputProps={{ className: INPUT_CLASS }}
                emptyAction={{
                  label: (query) => `Add "${query}" as a new customer`,
                  onAction: (query) => {
                    setCustomerId('');
                    setCustomerName(query);
                    setCustomerPhone('');
                    setContactPerson('');
                    setNewCustomer(true);
                  },
                }}
              />
            )}
            {!lockedQuery ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => {
                  setNewCustomer((value) => !value);
                  if (!newCustomer) setCustomerId('');
                }}
              >
                {newCustomer ? 'Pick from directory' : 'Add customer'}
              </Button>
            ) : null}
          </div>
          <label className={LABEL_CLASS}>
            Project location
            <input value={projectLocation} onChange={(event) => setProjectLocation(event.target.value)} disabled={lockedQuery} maxLength={200} className={INPUT_CLASS} />
          </label>
        </div>
        <label className={LABEL_CLASS}>
          Project description
          <textarea value={projectDescription} onChange={(event) => setProjectDescription(event.target.value)} disabled={lockedQuery} maxLength={1000} rows={4} className={`${INPUT_CLASS} resize-none`} />
        </label>
        <label className={LABEL_CLASS}>
          Project scope
          <textarea value={projectScope} onChange={(event) => setProjectScope(event.target.value)} disabled={lockedQuery} maxLength={500} rows={4} className={`${INPUT_CLASS} resize-none`} />
        </label>
        <label className={LABEL_CLASS}>
          Extra notes
          <textarea value={extraNotes} onChange={(event) => setExtraNotes(event.target.value)} disabled={lockedQuery} rows={3} className={`${INPUT_CLASS} resize-none`} />
        </label>
        {section === 'query' && !lockedQuery ? (
          <div className={LABEL_CLASS}>
            Client files
            <FileInput
              multiple
              className={INPUT_CLASS}
              selectedNames={clientFiles.map((file) => file.name)}
              onChange={(event) => setClientFiles(Array.from(event.target.files ?? []))}
            />
          </div>
        ) : (
          <p className={LABEL_CLASS}>Client files</p>
        )}
        <AttachmentFiles
          files={record?.attachments.filter((file) => file.kind === 'CLIENT') ?? []}
          pending={clientFiles.map((file) => file.name)}
        />
      </Section>

      {section !== 'query' ? (
        <Section
          eyebrow="Quotation"
          title={
            section === 'quotation' && record?.quotationNumber && access.quotationManage && splitQuotationSerial(quotationBaseFromDisplay(record.quotationNumber, record.quotationRevision)) ? (
              <button
                type="button"
                className="bg-transparent p-0 text-left font-semibold text-inherit underline-offset-2 hover:underline"
                onClick={() => setSerialOpen(true)}
              >
                {record.quotationNumber}
              </button>
            ) : (
              record?.quotationNumber || 'Quotation'
            )
          }
          description={record ? `Source query ${record.queryNumber}` : undefined}
          allowSticky
          collapsible={section === 'purchaseOrder'}
          defaultOpen
          hideDescriptionWhenCollapsed
        >
          <div className="grid gap-4 md:grid-cols-2">
            <label className={LABEL_CLASS}>
              When to start
              <DateField value={startDate} onChange={(event) => setStartDate(event.target.value)} disabled={!quotationEditable} className={INPUT_CLASS} />
            </label>
            {quotationDocument && optionBlocks(quotationDocument).length > 1 ? (
              <label className={LABEL_CLASS}>
                Accepted option
                <select
                  value={acceptedIndex ?? ''}
                  onChange={(event) => {
                    const value = event.target.value;
                    setAcceptedIndex(value === '' ? null : Number(value));
                  }}
                  disabled={!quotationEditable}
                  className={INPUT_CLASS}
                >
                  <option value="">Choose an option</option>
                  {optionBlocks(quotationDocument).map((block, index) => (
                    <option key={block.id} value={index}>{plainText(block.name) || `Option ${index + 1}`}</option>
                  ))}
                </select>
              </label>
            ) : <span />}
          </div>
          {section === 'quotation' && quotationSaveState === 'error' && quotationSaveError ? (
            <p role="alert" className="text-sm text-destructive">Not saved. {quotationSaveError}</p>
          ) : null}
          {quotationDocument ? (
            <div ref={sheetRef} className={`min-w-0 transition-opacity duration-200 ease-out ${sheetVisible ? 'opacity-100' : 'opacity-0'}`}>
              <QuotationSheet
                key={branchEpoch}
                document={quotationDocument}
                onChange={setQuotationDocument}
                readOnly={!quotationEditable}
                quotationNumber={record?.quotationNumber || ''}
                letterheadUrl={record?.company?.letterheadUrl}
                sourceCustomerName={record?.customer?.name || record?.customerName || ''}
                acceptedOptionIndex={section === 'purchaseOrder' ? acceptedIndex : null}
                po={section === 'purchaseOrder' && record?.poNumber ? { number: record.poNumber, date: poDate, value: poValue } : null}
              />
            </div>
          ) : null}

          {section === 'quotation' && record ? (
            <div className="space-y-3">
              <p className={LABEL_CLASS}>Previous versions</p>
              {record.quotationRevision > 0 && record.revisions.length < record.quotationRevision ? (
                <p className="text-sm text-muted-foreground">Revisions made before this update have no saved copy.</p>
              ) : null}
              {record.revisions.length === 0 ? (
                <p className="text-sm text-muted-foreground">No earlier version has been saved.</p>
              ) : revisionsQuery.isError ? (
                <p className="text-sm text-muted-foreground">Previous versions could not be loaded.</p>
              ) : !revisionsQuery.data ? (
                <div className="flex h-16 items-center justify-center">
                  <Spinner size="lg" />
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                    {revisionsQuery.data.map((revision) => (
                      <div
                        key={revision.id}
                        className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 hover:bg-muted/40 sm:items-center"
                        {...openOnDoubleClick(() => setViewChoice(revision))}
                      >
                        <dl className="grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-3">
                          <div className="min-w-0">
                            <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Number</dt>
                            <dd className="mt-0.5 truncate text-sm font-medium">{revision.quotationLabel}</dd>
                          </div>
                          <div>
                            <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Date</dt>
                            <dd className="mt-0.5 text-sm">{revisionDate(revision)}</dd>
                          </div>
                          <div>
                            <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Grand total</dt>
                            <dd className="mt-0.5 text-sm tabular-nums">{revisionMoney(revisionGrandTotal(revision))}</dd>
                          </div>
                        </dl>
                        <RowActions
                          actions={[
                            { label: 'View', icon: Eye, onClick: () => setViewChoice(revision) },
                            quotationEditable && { label: 'Revise', icon: FilePen, onClick: () => setReviseFrom(revision) },
                          ]}
                        />
                      </div>
                    ))}
                </div>
              )}
            </div>
          ) : null}
        </Section>
      ) : null}

      {section === 'quotation' && record ? (
        <QuotationDocumentsModal
          salesQueryId={record.id}
          canManage={quotationEditable}
          isOpen={documentsOpen}
          onClose={() => setDocumentsOpen(false)}
        />
      ) : null}

      {section === 'quotation' && record?.quotationNumber ? (
        <QuotationSerialModal
          recordId={record.id}
          quotationNumber={record.quotationNumber}
          quotationRevision={record.quotationRevision}
          isOpen={serialOpen}
          onClose={() => setSerialOpen(false)}
        />
      ) : null}

      {section === 'purchaseOrder' && record ? (
        <Section
          eyebrow="Purchase order"
          title={record.poNumber || 'Purchase order'}
          description={`Quotation ${record.quotationNumber || '—'} · Query ${record.queryNumber}`}
        >
          <CarriedQuotationDocuments
            files={(quotationDocumentsQuery.data?.documents ?? []).filter((file) => file.carriedToPurchaseOrder)}
          />
          <div className="grid gap-4 md:grid-cols-2">
            <label className={LABEL_CLASS}>
              PO number
              <input value={record.poNumber ?? ''} disabled className={INPUT_CLASS} />
            </label>
            <label className={LABEL_CLASS}>
              Customer LPO No
              <input value={customerLpoNumber} maxLength={100} onChange={(event) => setCustomerLpoNumber(event.target.value)} disabled={!purchaseOrderEditable} className={INPUT_CLASS} />
            </label>
            <label className={LABEL_CLASS}>
              PO date
              <DateField value={poDate} onChange={(event) => setPoDate(event.target.value)} disabled={!purchaseOrderEditable} className={INPUT_CLASS} />
            </label>
            <label className={LABEL_CLASS}>
              PO value {currency}
              <input type="number" step="0.01" value={poValue} onChange={(event) => setPoValue(event.target.value)} disabled={!purchaseOrderEditable} className={INPUT_CLASS} />
            </label>
            {purchaseOrderEditable ? (
              <div className={LABEL_CLASS}>
                PO file
                <FileInput
                  className={INPUT_CLASS}
                  selectedNames={poFile ? [poFile.name] : []}
                  onChange={(event) => setPoFile(event.target.files?.[0] ?? null)}
                />
              </div>
            ) : (
              <p className={LABEL_CLASS}>PO file</p>
            )}
          </div>
          <AttachmentFiles
            files={record.attachments.filter((file) => file.kind === 'PO')}
            pending={poFile ? [poFile.name] : []}
          />
          <label className={LABEL_CLASS}>
            Budget details
            <textarea value={budgetDetails} onChange={(event) => setBudgetDetails(event.target.value)} disabled={!purchaseOrderEditable} rows={4} className={`${INPUT_CLASS} resize-none`} />
          </label>
          <label className={LABEL_CLASS}>
            Extra notes
            <textarea value={purchaseOrderNotes} onChange={(event) => setPurchaseOrderNotes(event.target.value)} disabled={!purchaseOrderEditable} rows={3} className={`${INPUT_CLASS} resize-none`} />
          </label>
          <div className="flex flex-wrap gap-2">
            {record.job ? (
              <Button type="button" variant="outline" size="sm" data-nav-href={`/customers/jobs/${record.job!.id}`} onClick={() => router.push(`/customers/jobs/${record.job!.id}`)}>
                Open job {record.job.jobNumber}
              </Button>
            ) : purchaseOrderEditable && access.jobCreate ? (
              <Button type="button" size="sm" onClick={openCreateJob}>
                Create job
              </Button>
            ) : null}
          </div>
        </Section>
      ) : null}

      {record && record.stage === 'QUERY' && record.closure === 'OPEN' && access.queryManage ? (
        <Section eyebrow="Status" title="Reject">
          <label className={LABEL_CLASS}>
            Reason
            <input value={closureReason} onChange={(event) => setClosureReason(event.target.value)} className={INPUT_CLASS} />
          </label>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void onClosure('REJECTED')}>
            Reject
          </Button>
        </Section>
      ) : null}
      {record && record.stage !== 'QUERY' && record.closure === 'OPEN' && !record.jobId && (
        (record.stage === 'QUOTATION' && access.quotationManage) ||
        (record.stage === 'PURCHASE_ORDER' && access.purchaseOrdersManage)
      ) ? (
        <Section eyebrow="Status" title="Lost or cancelled">
          <div className="grid gap-4 md:grid-cols-2">
            <label className={LABEL_CLASS}>
              Status
              <select value={closure} onChange={(event) => setClosureValue(event.target.value as 'LOST' | 'CANCELLED')} className={INPUT_CLASS}>
                <option value="LOST">Lost</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
            </label>
            <label className={LABEL_CLASS}>
              Reason
              <input value={closureReason} onChange={(event) => setClosureReason(event.target.value)} className={INPUT_CLASS} />
            </label>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void onClosure(closure)}>
            Mark {closure === 'LOST' ? 'lost' : 'cancelled'}
          </Button>
        </Section>
      ) : null}
      {record && record.closure !== 'OPEN' ? (
        <Section eyebrow="Status" title={record.closure}>
          <p className="text-sm text-muted-foreground">{record.closureReason}</p>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void onClosure('OPEN')}>
            Reopen
          </Button>
        </Section>
      ) : null}

      <Modal
        isOpen={assignOpen}
        onClose={() => setAssignOpen(false)}
        title="Who should this quotation be assigned to?"
        description="This person can be the salesman, or someone else who has a sales permission."
        actions={
          <>
            <Button type="button" variant="ghost" size="sm" onClick={() => setAssignOpen(false)}>
              Cancel
            </Button>
            <Button type="button" size="sm" disabled={busy || !assigneeId} onClick={() => void onForwardQuotation()}>
              Assign and forward
            </Button>
          </>
        }
      >
        <SearchSelect
          items={salesmanItems}
          value={assigneeId}
          onChange={setAssigneeId}
          placeholder="Search a sales user…"
          openOnFocus
          minCharactersToSearch={0}
          dropdownInPortal
          inputProps={{ className: INPUT_CLASS }}
        />
      </Modal>

      <Modal
        isOpen={templateAskOpen}
        onClose={() => setTemplateAskOpen(false)}
        title="Do you want to save this as template?"
        size="sm"
        actions={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setTemplateAskOpen(false)}>
              No
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setTemplateAskOpen(false);
                setTemplateName('');
                setTemplateNameOpen(true);
              }}
            >
              Yes
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          The quotation number and the details at the top are filled in when this template is used. Item names stay, and unit price and quantity are saved blank.
        </p>
      </Modal>

      <Modal
        isOpen={templateNameOpen}
        onClose={() => {
          if (!createTemplateState.isLoading) setTemplateNameOpen(false);
        }}
        title="Enter name of the template"
        size="sm"
        actions={
          <>
            <Button type="button" variant="outline" size="sm" disabled={createTemplateState.isLoading} onClick={() => setTemplateNameOpen(false)}>
              Cancel
            </Button>
            <Button type="button" size="sm" disabled={createTemplateState.isLoading || !templateName.trim()} onClick={() => void onSaveTemplate()}>
              {createTemplateState.isLoading ? <Spinner size="sm" /> : 'Save'}
            </Button>
          </>
        }
      >
        <label className={LABEL_CLASS}>
          Template name
          <input
            value={templateName}
            onChange={(event) => setTemplateName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void onSaveTemplate();
              }
            }}
            maxLength={80}
            autoFocus
            className={INPUT_CLASS}
          />
        </label>
      </Modal>

      <Modal
        isOpen={reviseOpen}
        onClose={() => {
          if (!reviseState.isLoading) setReviseOpen(false);
        }}
        title="Issue the next revision?"
        description={
          record
            ? `The quotation number will be ${nextQuotationLabel(record.quotationNumber, record.quotationRevision)}.`
            : undefined
        }
        size="sm"
        actions={
          <>
            <Button type="button" variant="outline" size="sm" disabled={reviseState.isLoading} onClick={() => setReviseOpen(false)}>
              Cancel
            </Button>
            <Button type="button" size="sm" disabled={reviseState.isLoading || !quotationDocument} onClick={() => void onRevise()}>
              {reviseState.isLoading ? <Spinner size="sm" /> : 'Revise'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          The current quotation is kept as the previous version. The new revision uses the next number.
        </p>
      </Modal>

      <Modal
        isOpen={Boolean(reviseFrom)}
        onClose={() => setReviseFrom(null)}
        title={reviseFrom ? `Do you want to revise from ${reviseFrom.quotationLabel}?` : 'Revise'}
        size="sm"
        actions={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setReviseFrom(null)}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={() => reviseFrom && void onReviseFrom(reviseFrom)}>
              Open in Quotation document
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          {record
            ? `This version opens in the quotation document. A change saves automatically as ${nextQuotationLabel(record.quotationNumber, record.quotationRevision)}, and the earlier versions stay linked.`
            : 'This version opens in the quotation document.'}
        </p>
      </Modal>

      {id && logOpen ? <SalesWorkLogDialog id={id} onClose={() => setLogOpen(false)} /> : null}

      <Modal
        isOpen={Boolean(viewChoice)}
        onClose={() => setViewChoice(null)}
        title={viewChoice?.quotationLabel || 'Previous version'}
        size="sm"
      >
        <div className="flex flex-col gap-2">
          <Button type="button" variant="outline" size="sm" disabled={Boolean(pdfRevision)} onClick={() => viewChoice && openRevisionPdf(viewChoice)}>
            {pdfRevision ? 'Preparing PDF…' : 'View as PDF'}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              if (!viewChoice) return;
              setDocumentRevision(viewChoice);
              setViewChoice(null);
            }}
          >
            View as Document
          </Button>
        </div>
      </Modal>
      {portalReady && documentRevision ? createPortal(
        <div className="fixed inset-0 z-[80]" role="dialog" aria-modal="true" aria-label={documentRevision.quotationLabel}>
          <div className="absolute inset-0 bg-black/60" />
          <button
            type="button"
            aria-label="Close"
            onClick={() => setDocumentRevision(null)}
            className="fixed right-4 top-4 z-20 inline-flex size-9 items-center justify-center rounded-full bg-background text-foreground shadow-md"
          >
            <X className="size-5" aria-hidden />
          </button>
          <div className="relative z-10 h-full overflow-auto" onClick={() => setDocumentRevision(null)}>
            <div className="mx-auto w-fit max-w-full px-4 py-10" onClick={(event) => event.stopPropagation()}>
              {readQuotationDocument(documentRevision.snapshot.quotationDocument) ? (
                <QuotationSheet
                  document={readQuotationDocument(documentRevision.snapshot.quotationDocument)!}
                  readOnly
                  quotationNumber={documentRevision.quotationLabel}
                  letterheadUrl={record?.company?.letterheadUrl}
                />
              ) : (
                <div className="w-[min(210mm,calc(100vw-2rem))] space-y-4 rounded-md bg-background p-6 text-sm shadow-lg">
                  <p className="text-muted-foreground">
                    {documentRevision.snapshot.quotationMode === 'MULTIPLE' ? 'Multiple options' : 'Single option'}
                    {documentRevision.snapshot.startDate ? ` · Start ${dateInputValue(documentRevision.snapshot.startDate)}` : ''}
                  </p>
                  {documentRevision.snapshot.options.map((option, optionIndex) => {
                    const subtotal = option.lines.reduce((sum, line) => sum + Number(line.lineTotal || 0), 0);
                    return (
                      <div key={optionIndex} className="space-y-2 rounded-lg border border-border p-3">
                        <p className="font-medium">{option.name || `Option ${optionIndex + 1}`}</p>
                        {option.lines.map((line, lineIndex) => (
                          <div key={lineIndex}>
                            <p>
                              {line.item} · {line.quantity} × {line.unitPrice} = {Number(line.lineTotal).toFixed(2)}
                            </p>
                            {line.fields.map((field, fieldIndex) => (
                              <p key={fieldIndex} className="text-muted-foreground">
                                {field.value || field.label}
                              </p>
                            ))}
                          </div>
                        ))}
                        <p>VAT {Number(option.vatAmount).toFixed(2)} · Grand total {(subtotal + Number(option.vatAmount || 0)).toFixed(2)}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
      {portalReady && (pdfRevision || pdfReadyUrl) ? createPortal(
        <>
          {pdfRevision && readQuotationDocument(pdfRevision.snapshot.quotationDocument) ? (
            <div ref={pdfRootRef} className="pointer-events-none fixed left-0 top-0 z-[80] w-[210mm]" aria-hidden>
              <QuotationSheet
                document={readQuotationDocument(pdfRevision.snapshot.quotationDocument)!}
                readOnly
                quotationNumber={pdfRevision.quotationLabel}
                letterheadUrl={record?.company?.letterheadUrl}
              />
            </div>
          ) : null}
          <div className="fixed inset-0 z-[90] flex items-center justify-center bg-background">
            <div className="flex w-72 flex-col items-center gap-3 rounded-xl bg-card px-6 py-6 text-center text-card-foreground shadow-2xl">
              {pdfRevision ? (
                <>
                  <Spinner />
                  <p className="text-sm font-medium">Preparing PDF…</p>
                </>
              ) : (
                <>
                  <p className="text-sm font-medium">PDF is ready</p>
                  <Button type="button" size="sm" onClick={openPreparedPdf}>Open PDF</Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => {
                    if (pdfReadyUrl) URL.revokeObjectURL(pdfReadyUrl);
                    setPdfReadyUrl(null);
                  }}>Close</Button>
                </>
              )}
            </div>
          </div>
        </>,
        document.body,
      ) : null}

      <Modal
        isOpen={jobOpen}
        onClose={() => !jobSaving && setJobOpen(false)}
        title="Create job"
        description="The job number is assigned when you create the job."
        actions={
          <>
            <Button type="button" variant="ghost" size="sm" disabled={jobSaving} onClick={() => setJobOpen(false)}>
              Cancel
            </Button>
            <Button type="button" size="sm" disabled={jobSaving} onClick={() => void onCreateJob()}>
              Create job
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Query {record?.queryNumber}. Quotation {record?.quotationNumber}. Purchase order {record?.poNumber}. Customer {record?.displayCustomerName}.
          </p>
          {access.customerEdit ? (
            <div className="grid gap-4 md:grid-cols-2">
              <label className={LABEL_CLASS}>Email<input value={email} onChange={(event) => setEmail(event.target.value)} className={INPUT_CLASS} /></label>
              <label className={LABEL_CLASS}>Address<textarea value={address} onChange={(event) => setAddress(event.target.value)} rows={2} className={`${INPUT_CLASS} resize-none`} /></label>
              <label className={LABEL_CLASS}>Trade license<input value={tradeLicenseNumber} onChange={(event) => setTradeLicenseNumber(event.target.value)} className={INPUT_CLASS} /></label>
              <label className={LABEL_CLASS}>Authority<input value={tradeLicenseAuthority} onChange={(event) => setTradeLicenseAuthority(event.target.value)} className={INPUT_CLASS} /></label>
              <label className={LABEL_CLASS}>License expiry<DateField value={tradeLicenseExpiry} onChange={(event) => setTradeLicenseExpiry(event.target.value)} className={INPUT_CLASS} /></label>
              <label className={LABEL_CLASS}>TRN<input value={trnNumber} onChange={(event) => setTrnNumber(event.target.value)} className={INPUT_CLASS} /></label>
            </div>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
