'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import toast from 'react-hot-toast';
import { DocumentRenderer } from '@/components/print-builder/DocumentRenderer';
import { readCompanyDocumentTemplates } from '@/lib/utils/companyPrintTemplates';
import { formatDeliveryNoteCustomItemBullet } from '@/lib/utils/deliveryNoteCustomItems';
import { buildDataContext } from '@/lib/utils/templateData';
import { DEFAULT_DELIVERY_NOTE } from '@/lib/utils/documentDefaults';
import type { DocumentTemplate } from '@/lib/types/documentTemplate';
import {
  deliveryNotePrintItemType,
  filterTemplatesForDeliveryNotePrint,
} from '@/lib/utils/printItemTypes';
import {
  DELIVERY_NOTE_PRINT_DONE,
  DELIVERY_NOTE_PRINT_ERROR,
} from '@/lib/print/openDeliveryNotePrint';
import { prefersPrintWindow, waitForPrintImages } from '@/lib/print/printEnvironment';
import { withPrintLetterhead } from '@/lib/utils/companyLetterhead';

interface Transaction {
  id: string;
  companyId: string;
  isDeliveryNote: boolean;
  notes?: string;
  date: string;
  totalCost: number;
  quantity: number;
  deliveryNote?: {
    id: string;
    number: number;
    contactPerson?: string | null;
    deliveryType?: string | null;
    customItemsJson?: unknown;
  } | null;
  material?: { name: string; unit: string; unitCost: number };
  job?: { jobNumber: string; description: string; site?: string; lpoNumber?: string; quotationNumber?: string };
  performedByUser?: {
    id: string;
    name?: string | null;
    email?: string | null;
    image?: string | null;
    signatureUrl?: string | null;
  } | null;
}

interface Company {
  id: string;
  name: string;
  address?: string;
  phone?: string;
  email?: string;
  letterheadUrl?: string;
  printTemplates?: any[] | null;
}

export default function PrintDeliveryNotePage() {
  const { data: session } = useSession();
  const searchParams = useSearchParams();
  const router = useRouter();
  const transactionId = searchParams.get('id');
  const deliveryNoteId = searchParams.get('deliveryNoteId');
  const templateId = searchParams.get('templateId');
  const embed = searchParams.get('embed') === '1';

  const notifyParent = useCallback(
    (type: string, message?: string) => {
      if (!embed || window.parent === window) return;
      window.parent.postMessage({ type, message }, window.location.origin);
    },
    [embed]
  );

  const [transaction, setTransaction] = useState<Transaction | null>(null);
  const [deliveryNoteEntity, setDeliveryNoteEntity] = useState<Record<string, unknown> | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const [loading, setLoading] = useState(true);
  const [screenPageCount, setScreenPageCount] = useState(1);

  useEffect(() => {
    if (!transactionId && !deliveryNoteId) {
      setLoading(false);
      const msg = 'No delivery note or transaction reference provided';
      if (embed) {
        notifyParent(DELIVERY_NOTE_PRINT_ERROR, msg);
      } else {
        toast.error(msg);
        router.back();
      }
      return;
    }

    if (deliveryNoteId && !transactionId && !session?.user?.activeCompanyId) {
      return;
    }

    let cancelled = false;

    const load = async () => {
      try {
        if (transactionId) {
          const txnRes = await fetch(`/api/transactions/${transactionId}`);

          if (!txnRes.ok) {
            const msg = 'Transaction not found';
            if (embed) notifyParent(DELIVERY_NOTE_PRINT_ERROR, msg);
            else {
              toast.error(msg);
              router.back();
            }
            return;
          }

          const txnData = await txnRes.json();
          const txn = txnData.data as Transaction;
          if (cancelled) return;
          setTransaction(txn);

          const linkedDeliveryNoteId = txn.deliveryNote?.id;
          if (linkedDeliveryNoteId) {
            const dnRes = await fetch(
              `/api/delivery-notes/${encodeURIComponent(linkedDeliveryNoteId)}`
            );
            if (dnRes.ok && !cancelled) {
              const dnJson = await dnRes.json();
              if (dnJson.data) {
                setDeliveryNoteEntity(dnJson.data as Record<string, unknown>);
              }
            }
          }

          const cid = txn?.companyId;
          if (cid) {
            const companyRes = await fetch(`/api/companies/${cid}`);
            if (companyRes.ok && !cancelled) {
              const companyJson = await companyRes.json();
              setCompany(withPrintLetterhead(companyJson.data as Company));
            }
          }
        } else if (deliveryNoteId && session?.user?.activeCompanyId) {
          const dnRes = await fetch(`/api/delivery-notes/${encodeURIComponent(deliveryNoteId)}`);
          const dnJson = await dnRes.json();
          if (!dnRes.ok || !dnJson.data) {
            const msg = dnJson.error || 'Delivery note not found';
            if (embed) notifyParent(DELIVERY_NOTE_PRINT_ERROR, msg);
            else {
              toast.error(msg);
              router.back();
            }
            return;
          }

          const dn = dnJson.data as Record<string, unknown> & {
            id: string;
            number: number;
            date: string;
            documentNotes: string | null;
            contactPerson?: string | null;
            customItemsJson: unknown;
            job: Record<string, unknown> | null;
            deliveryType?: string;
          };
          setDeliveryNoteEntity(dn);

          let notesBody = (dn.documentNotes ?? '').trim();
          notesBody = notesBody ? `${notesBody}\n` : '';
          notesBody += `--- DELIVERY NOTE #${dn.number}\n`;
          const contact =
            (typeof dn.contactPerson === 'string' ? dn.contactPerson.trim() : '') ||
            (typeof dn.job?.contactPerson === 'string' ? dn.job.contactPerson.trim() : '');
          if (contact) {
            notesBody += `--- DELIVERY CONTACT PERSON: ${contact}\n`;
          }
          notesBody += '--- DELIVERY NOTE ITEMS (For Printing) ---\n';
          if (Array.isArray(dn.customItemsJson)) {
            for (const row of dn.customItemsJson as Array<Record<string, unknown>>) {
              notesBody += `${formatDeliveryNoteCustomItemBullet({
                name: String(row.name ?? ''),
                description: typeof row.description === 'string' ? row.description : '',
                qty: String(row.qty ?? ''),
                unit: String(row.unit ?? ''),
              })}\n`;
            }
          }

          const companyId = session.user.activeCompanyId;
          const synthetic: Transaction = {
            id: dn.id,
            companyId,
            isDeliveryNote: true,
            notes: notesBody.trim(),
            date: typeof dn.date === 'string' ? dn.date : new Date(dn.date).toISOString(),
            totalCost: 0,
            quantity: 0,
            deliveryNote: {
              id: dn.id,
              number: dn.number,
              contactPerson: dn.contactPerson ?? null,
              customItemsJson: dn.customItemsJson,
              deliveryType: dn.deliveryType ?? null,
            },
            job: dn.job as unknown as Transaction['job'],
            material: undefined,
            performedByUser: null,
          };
          if (cancelled) return;
          setTransaction(synthetic);

          const companyRes = await fetch(`/api/companies/${companyId}`);
          if (companyRes.ok && !cancelled) {
            const companyJson = await companyRes.json();
            setCompany(withPrintLetterhead(companyJson.data as Company));
          }
        }
      } catch (err) {
        console.error('Failed to load data:', err);
        const msg = 'Failed to load delivery note';
        if (embed) notifyParent(DELIVERY_NOTE_PRINT_ERROR, msg);
        else toast.error(msg);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [transactionId, deliveryNoteId, router, session?.user?.activeCompanyId, embed, notifyParent]);

  // Auto-print after data loads (desktop embed / direct desktop view only).
  // Mobile browsers block print() inside hidden iframes and often outside a tap gesture.
  useEffect(() => {
    if (!loading && transaction && company) {
      if (!embed && prefersPrintWindow()) return;

      let cancelled = false;
      const timer = setTimeout(async () => {
        await waitForPrintImages();
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (!cancelled) window.print();
          });
        });
      }, 500);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }
  }, [loading, transaction, company, embed]);

  useEffect(() => {
    if (!embed) return;
    const onAfterPrint = () => {
      notifyParent(DELIVERY_NOTE_PRINT_DONE);
    };
    window.addEventListener('afterprint', onAfterPrint);
    return () => window.removeEventListener('afterprint', onAfterPrint);
  }, [embed, notifyParent]);

  // Screen preview: estimate number of A4 pages and expose it to CSS.
  useEffect(() => {
    if (loading || !transaction || !company) return;
    const root = document.querySelector('.document-renderer-root') as HTMLElement | null;
    if (!root) return;
    const widthPx = root.getBoundingClientRect().width || 1;
    const pxPerMm = widthPx / 210;
    const pagePx = 297 * pxPerMm;
    const pages = Math.max(1, Math.ceil(root.scrollHeight / pagePx));
    setScreenPageCount(pages);
  }, [loading, transaction, company, templateId]);

  useEffect(() => {
    if (!embed || loading) return;
    if (!transaction || !company) {
      notifyParent(DELIVERY_NOTE_PRINT_ERROR, 'Failed to load data');
    }
  }, [embed, loading, transaction, company, notifyParent]);

  if (loading) {
    if (embed) return null;
    return (
      <div className="min-h-screen flex items-center justify-center bg-white">
        <p style={{ color: '#666', fontFamily: 'Arial' }}>Loading document...</p>
      </div>
    );
  }

  if (!transaction || !company) {
    if (embed) return null;
    return (
      <div className="min-h-screen flex items-center justify-center bg-white">
        <p style={{ color: '#c00', fontFamily: 'Arial' }}>Failed to load data</p>
      </div>
    );
  }

  const deliveryType =
    (typeof deliveryNoteEntity?.deliveryType === 'string' ? deliveryNoteEntity.deliveryType : null) ??
    transaction.deliveryNote?.deliveryType ??
    null;
  const printItemType = deliveryNotePrintItemType(deliveryType);

  // Resolve template (supports array or { templates: [...] } company storage)
  const companyTemplates = readCompanyDocumentTemplates(company.printTemplates);
  const templatePool = filterTemplatesForDeliveryNotePrint(companyTemplates, deliveryType);
  let template: DocumentTemplate = DEFAULT_DELIVERY_NOTE;
  if (companyTemplates.length > 0) {
    if (templateId) {
      const found = companyTemplates.find((t) => t.id === templateId);
      if (found) template = found;
    } else if (templatePool.length > 0) {
      template = templatePool.find((t) => t.isDefault) ?? templatePool[0];
    }
  }

  const creatorOrFallbackUser = transaction.performedByUser ?? {
    name: session?.user?.name,
    image: session?.user?.image,
    signatureUrl: session?.user?.signatureUrl,
  };

  const data = buildDataContext(
    printItemType,
    (deliveryNoteEntity ?? transaction) as any,
    company as any,
    creatorOrFallbackUser
  );

  return (
    <div className="delivery-note-print-root">
      {/* Print-specific CSS */}
      <style>{`
        /* Reset everything for print */
        *, *::before, *::after {
          box-sizing: border-box;
        }

        html, body,
        .delivery-note-print-root,
        .delivery-note-print-root * {
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
        }

        html, body, .delivery-note-print-root {
          margin: 0;
          padding: 0;
          background: #ffffff;
          color: #0f172a;
          color-scheme: light;
        }

        @page {
          size: A4;
          margin: 0;
        }

        @media print {
          html, body, .delivery-note-print-root {
            background: #ffffff !important;
            color: #0f172a !important;
            color-scheme: light !important;
          }

          /* Hide screen-only controls */
          .screen-only {
            display: none !important;
          }

          /* Let tables break across pages with repeated headers */
          thead {
            display: table-header-group;
          }

          /* Prevent rows from splitting across pages */
          tr {
            page-break-inside: avoid;
            break-inside: avoid;
          }

          /* Prevent signatures from splitting */
          .document-renderer > div:last-child {
            page-break-inside: avoid;
            break-inside: avoid;
          }

          /* Avoid phantom blank pages from fixed outer min-height */
          .document-renderer-root {
            min-height: auto !important;
            height: auto !important;
          }
        }

        @media screen {
          body {
            background: #e5e7eb;
          }
          .print-toolbar {
            position: fixed;
            top: 0;
            left: 0;
            right: 0;
            padding: 12px 20px;
            background: #1e293b;
            display: flex;
            align-items: center;
            gap: 12px;
            z-index: 100;
            box-shadow: 0 2px 10px rgba(0,0,0,0.3);
          }
          .print-toolbar button {
            padding: 8px 20px;
            border: none;
            border-radius: 6px;
            cursor: pointer;
            font-weight: 600;
            font-size: 14px;
          }
          @media (pointer: coarse) {
            .print-toolbar {
              top: auto;
              bottom: 0;
              padding: 12px 16px calc(12px + env(safe-area-inset-bottom, 0px));
              gap: 10px;
            }
            .print-toolbar button {
              flex: 1;
              min-height: 44px;
              font-size: 15px;
            }
          }
          .print-page-wrapper {
            max-width: 210mm;
            margin: 20px auto;
            box-shadow: 0 4px 20px rgba(0,0,0,0.15);
            position: relative;
            --preview-total-pages: 1;
          }

          /* Screen-only visual page separators */
          .screen-page-separator {
            position: absolute;
            left: 0;
            right: 0;
            border-top: 1px dashed rgba(71, 85, 105, 0.45);
            pointer-events: none;
          }

          .screen-page-label {
            position: absolute;
            right: 8px;
            transform: translateY(-50%);
            font-size: 10px;
            color: #64748b;
            background: rgba(255,255,255,0.8);
            padding: 2px 6px;
            border-radius: 999px;
            pointer-events: none;
          }

          /* In screen preview, show total pages from JS-estimated count */
          .print-page-total::before {
            content: var(--preview-total-pages);
          }
        }
      `}</style>

      {/* Screen-only controls (hidden in embedded direct-print mode) */}
      {!embed && (
      <div className="screen-only print-toolbar">
        <button
          type="button"
          onClick={() => window.print()}
          style={{
            background: '#059669', color: '#fff',
          }}
        >
          Print
        </button>
        <button
          type="button"
          onClick={() => window.close()}
          style={{
            background: '#475569', color: '#fff',
          }}
        >
          Close
        </button>
        <span style={{ color: '#94a3b8', fontSize: '13px', marginLeft: '8px' }}>
          {template.name} &mdash; DN #{(data as any).dn?.number ?? ''}
        </span>
      </div>
      )}

      {/* Spacer for the fixed header on screen */}
      {!embed && <div className="screen-only" style={{ height: prefersPrintWindow() ? '0' : '60px', paddingBottom: prefersPrintWindow() ? 'calc(72px + env(safe-area-inset-bottom, 0px))' : 0 }} />}

      {/* The actual document */}
      <div
        className="print-page-wrapper"
        style={{ ['--preview-total-pages' as any]: `"${screenPageCount}"` }}
      >
        <div className="screen-only">
          {Array.from({ length: Math.max(0, screenPageCount - 1) }).map((_, i) => (
            <div
              key={`sep-${i}`}
              className="screen-page-separator"
              style={{ top: `${(i + 1) * 297}mm` }}
            />
          ))}
          {Array.from({ length: screenPageCount }).map((_, i) => (
            <div
              key={`lbl-${i}`}
              className="screen-page-label"
              style={{ top: `${(i + 1) * 297 - 6}mm` }}
            >
              Page {i + 1} / {screenPageCount}
            </div>
          ))}
        </div>
        <DocumentRenderer template={template} data={data} mode="print" />
      </div>
    </div>
  );
}
