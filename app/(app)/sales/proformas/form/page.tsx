'use client';

import { Suspense } from 'react';

import ProformaForm from '@/components/sales/ProformaForm';
import Spinner from '@/components/ui/Spinner';

export default function SalesProformaFormPage() {
  return (
    <Suspense fallback={<div className="flex h-64 items-center justify-center"><Spinner size="lg" /></div>}>
      <ProformaForm />
    </Suspense>
  );
}
