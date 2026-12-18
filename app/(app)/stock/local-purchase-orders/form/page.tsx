'use client';

import { Suspense } from 'react';

import LpoForm from '@/components/stock/LpoForm';
import Spinner from '@/components/ui/Spinner';

export default function LocalPurchaseOrderFormPage() {
  return (
    <Suspense fallback={<div className="flex h-64 items-center justify-center"><Spinner size="lg" /></div>}>
      <LpoForm />
    </Suspense>
  );
}
