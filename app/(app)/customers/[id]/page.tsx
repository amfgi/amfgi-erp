'use client';

import { useParams } from 'next/navigation';

import CustomerProfileView from '@/components/customers/CustomerProfileView';

export default function CustomerDetailsPage() {
  const params = useParams();
  const id = params.id as string;
  return <CustomerProfileView customerId={id} />;
}
