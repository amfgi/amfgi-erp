'use client';

import { Suspense } from 'react';

import ProformaForm from '@/components/sales/ProformaForm';
import Spinner from '@/components/ui/Spinner';

/** The invoice editor: the same A4 sheet as the proforma, posted to the books when issued. */
export default function SalesInvoiceFormPage() {
  return (
    <Suspense fallback={<div className="flex h-64 items-center justify-center"><Spinner size="lg" /></div>}>
      <ProformaForm mode="invoice" />
    </Suspense>
  );
}
