'use client';

import { useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';

import { QuotationSheet } from '@/components/sales/QuotationSheet';
import { formatVatPercent } from '@/lib/accounting/vatRate';
import { useVatRate } from '@/lib/accounting/useVatRate';
import { documentFromRecord, quotationFileName, readQuotationDocument } from '@/lib/sales/quotationDocument';
import { dateInputValue } from '@/lib/sales/format';
import { useGetSalesQueryQuery } from '@/store/hooks';
import Spinner from '@/components/ui/Spinner';

function SalesQuotationPrint() {
  const params = useSearchParams();
  const id = params.get('id') ?? '';
  const copy = params.get('copy') === 'po' ? 'po' : 'quotation';
  const query = useGetSalesQueryQuery(id, { skip: !id });
  const record = query.data;
  const { hundredths, failed } = useVatRate();
  const vatRateLabel = hundredths == null ? null : formatVatPercent(hundredths);
  const savedDocument = record ? readQuotationDocument(record.quotationDocument) : null;

  useEffect(() => {
    if (!record) return;
    if (!savedDocument && vatRateLabel == null) return;
    const previousTitle = window.document.title;
    window.document.title = quotationFileName(documentFromRecord(record, vatRateLabel), record.quotationNumber || '');
    return () => {
      window.document.title = previousTitle;
    };
  }, [record, savedDocument, vatRateLabel]);

  if (!id) return <p className="p-6 text-sm">Missing quotation.</p>;
  if (!query.isLoading && record && !savedDocument && failed) {
    return <p className="p-6 text-sm">Could not load the VAT rate.</p>;
  }
  if (query.isLoading || !record || (!savedDocument && vatRateLabel == null)) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  const accepted = record.options.findIndex((option) => option.isAccepted);
  const document = documentFromRecord(record, vatRateLabel);

  return (
    <main className="bg-white p-4 print:p-0">
      <style>{`@media print { @page { size: A4; margin: 0; } body { background: white !important; } }`}</style>
      <QuotationSheet
        document={document}
        readOnly
        quotationNumber={record.quotationNumber || ''}
        letterheadUrl={record.company?.letterheadUrl}
        acceptedOptionIndex={copy === 'po' ? (accepted >= 0 ? accepted : 0) : null}
        po={copy === 'po' && record.poNumber ? {
          number: record.poNumber,
          date: dateInputValue(record.poDate),
          value: record.poValue != null ? String(record.poValue) : '',
        } : null}
      />
    </main>
  );
}

export default function SalesQuotationPrintPage() {
  return (
    <Suspense fallback={<div className="flex h-64 items-center justify-center"><Spinner size="lg" /></div>}>
      <SalesQuotationPrint />
    </Suspense>
  );
}
