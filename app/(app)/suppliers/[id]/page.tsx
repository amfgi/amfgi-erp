'use client';

import { useParams } from 'next/navigation';

import SupplierProfileView from '@/components/suppliers/SupplierProfileView';

export default function SupplierDetailsPage() {
  const params = useParams();
  const id = params.id as string;
  return <SupplierProfileView supplierId={id} />;
}
