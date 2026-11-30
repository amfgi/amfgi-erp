'use client';

import { useParams } from 'next/navigation';

import InvoiceDetailPage from '@/components/sales/InvoiceDetailPage';

export default function SalesInvoicePage() {
  const params = useParams<{ id: string }>();
  return <InvoiceDetailPage invoiceId={params.id} />;
}
