'use client';

import { Fragment, useMemo, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { PAGE_INNER_MM } from '@/components/documents/editor/pagination';
import { useSheetEditor } from '@/components/documents/editor/useSheetEditor';
import { padImageUrl } from '@/lib/sales/quotationDocument';
import { formatDate } from '@/lib/utils/formatters';
import type { WarehouseTransferDetail } from '@/store/api/endpoints/transactions';

const CELL = 'border border-black px-1.5 py-1';
const LABEL_CELL = `${CELL} bg-[#f1f5f9] font-bold`;

export function formatTransferQuantity(value: number) {
  return value.toLocaleString('en-US', { maximumFractionDigits: 3 });
}

function ItemsTable({ head, joined, children }: { head?: boolean; joined?: boolean; children: ReactNode }) {
  return (
    <table
      className={`quotation-item-table w-full table-fixed border-collapse border border-black text-[10pt] leading-snug ${joined ? 'sheet-joined' : ''}`}
    >
      <colgroup>
        <col style={{ width: '8%' }} />
        <col style={{ width: '60%' }} />
        <col style={{ width: '16%' }} />
        <col style={{ width: '16%' }} />
      </colgroup>
      {head ? (
        <thead>
          <tr className="bg-[#f1f5f9]">
            {['SL', 'Material', 'Quantity', 'Unit'].map((label) => (
              <th key={label} className="border border-black px-1.5 py-1 text-center font-bold">
                {label}
              </th>
            ))}
          </tr>
        </thead>
      ) : null}
      <tbody>{children}</tbody>
    </table>
  );
}

/** The transfer as an A4 paper on the company letterhead. Stock papers carry no prices. */
export function WarehouseTransferSheet({ transfer }: { transfer: WarehouseTransferDetail }) {
  const blockIds = useMemo(
    () => [
      'header',
      'items',
      ...transfer.lines.slice(1).map((line) => `row:${line.id}`),
      ...(transfer.notes?.trim() ? ['notes'] : []),
      'sign',
    ],
    [transfer],
  );
  const { sheetRef, pages } = useSheetEditor<WarehouseTransferDetail>({ document: transfer, readOnly: true, blockIds });
  const pad = padImageUrl(transfer.company.letterheadUrl);

  function lineRow(index: number) {
    const line = transfer.lines[index];
    if (!line) return null;
    return (
      <tr key={line.id}>
        <td className={`${CELL} text-center`}>{index + 1}</td>
        <td className={`${CELL} wrap-break-word`}>{line.materialName}</td>
        <td className={`${CELL} text-right tabular-nums`}>{formatTransferQuantity(line.quantity)}</td>
        <td className={`${CELL} text-center`}>{line.unit}</td>
      </tr>
    );
  }

  function renderHeader() {
    return (
      <div className="text-[10pt]">
        <h2 className="quotation-doc-title text-center">WAREHOUSE TRANSFER NOTE</h2>
        <table className="mt-3 w-full table-fixed border-collapse">
          <colgroup>
            <col style={{ width: '18%' }} />
            <col style={{ width: '40%' }} />
            <col style={{ width: '18%' }} />
            <col style={{ width: '24%' }} />
          </colgroup>
          <tbody>
            <tr>
              <td className={LABEL_CELL}>From warehouse</td>
              <td className={`${CELL} wrap-break-word`}>{transfer.sourceWarehouseName}</td>
              <td className={LABEL_CELL}>Transfer No.</td>
              <td className={CELL}>{transfer.transferNumber}</td>
            </tr>
            <tr>
              <td className={LABEL_CELL}>To warehouse</td>
              <td className={`${CELL} wrap-break-word`}>{transfer.destinationWarehouseName}</td>
              <td className={LABEL_CELL}>Date</td>
              <td className={CELL}>{formatDate(transfer.date)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    );
  }

  function renderBlock(id: string) {
    if (id === 'items') return <ItemsTable head>{lineRow(0)}</ItemsTable>;
    if (id.startsWith('row:')) {
      const index = transfer.lines.findIndex((line) => line.id === id.slice(4));
      return <ItemsTable joined>{lineRow(index)}</ItemsTable>;
    }
    if (id === 'notes') {
      return (
        <div className="text-[10pt]">
          <p className="font-bold">Notes</p>
          <p className="whitespace-pre-line wrap-break-word">{transfer.notes?.trim()}</p>
        </div>
      );
    }
    return (
      <div className="grid grid-cols-3 gap-x-8 px-[4mm] pt-4 text-center text-[10pt]">
        <div className="flex min-h-[14mm] items-end justify-center pb-0.5">{transfer.createdByName}</div>
        <div />
        <div />
        <div className="border-t border-black pt-0.5">Prepared By</div>
        {[
          ['Dispatched By', transfer.sourceWarehouseName],
          ['Received By', transfer.destinationWarehouseName],
        ].map(([label, warehouse]) => (
          <div key={label} className="border-t border-black pt-0.5">
            <div>{label}</div>
            <div className="wrap-break-word font-bold">{warehouse}</div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div ref={sheetRef} className="quotation-sheet">
      <div className="quotation-pages flex flex-col gap-8">
        {pages.map((page, pageIndex) => (
          <article
            key={pageIndex}
            className="quotation-page quotation-pad relative mx-auto shrink-0 overflow-hidden shadow"
            style={{ width: '210mm', height: '297mm', fontFamily: 'Calibri, Candara, Arial, sans-serif' }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- the pad must be a plain image for the PDF capture */}
            {pad ? <img src={pad} alt="" className="pointer-events-none absolute inset-0 h-full w-full object-fill" /> : null}
            <div className="relative z-[1] h-full px-[14mm] pb-[26mm] pt-[40mm]">
              <div data-quotation-frame className="flex flex-col overflow-hidden" style={{ height: `${PAGE_INNER_MM}mm` }}>
                {page.some((slice) => slice.id === 'header') ? (
                  <div data-break="header" className="shrink-0">
                    {renderHeader()}
                  </div>
                ) : null}
                {page
                  .filter((slice) => slice.id !== 'header')
                  .map((slice, sliceIndex) => {
                    const isFirst = slice.top === 0;
                    const pageTop = sliceIndex === 0 && !page.some((entry) => entry.id === 'header');
                    const gap = slice.id.startsWith('row:') ? 0 : 4;
                    return (
                      <Fragment key={`${slice.id}:${slice.top}`}>
                        {/* The signatures sit at the foot of the page. */}
                        {slice.id === 'sign' && isFirst ? <div aria-hidden className="min-h-0 flex-1" /> : null}
                        <section
                          data-break={isFirst ? slice.id : undefined}
                          data-block={slice.id}
                          data-page-top={pageTop ? '' : undefined}
                          className="quotation-section sheet-full-width relative shrink-0"
                          style={{ marginTop: isFirst ? `${gap}mm` : 0 }}
                        >
                          <div
                            data-slice-clip
                            style={slice.height > 0 ? { height: slice.height, overflow: 'hidden' } : undefined}
                          >
                            <div className="quotation-block-full" style={slice.top > 0 ? { marginTop: -slice.top } : undefined}>
                              {renderBlock(slice.id)}
                            </div>
                          </div>
                        </section>
                      </Fragment>
                    );
                  })}
              </div>
            </div>
            <p className="absolute bottom-[18mm] right-[14mm] z-[1] text-[8.5pt] text-slate-600">
              Page {pageIndex + 1} of {pages.length}
            </p>
          </article>
        ))}
      </div>
    </div>
  );
}

/** The sheet laid out off screen, for the PDF. Give it the transfer only once the PDF is asked for. */
export function WarehouseTransferPdfHost({
  transfer,
  rootId,
}: {
  transfer: WarehouseTransferDetail | null;
  rootId: string;
}) {
  if (!transfer) return null;
  return createPortal(
    <div id={rootId} className="pointer-events-none fixed left-0 top-0 -z-10 h-0 w-[210mm] overflow-hidden" aria-hidden>
      <WarehouseTransferSheet transfer={transfer} />
    </div>,
    document.body,
  );
}
