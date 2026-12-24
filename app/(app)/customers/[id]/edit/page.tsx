'use client';

import { useParams } from 'next/navigation';
import CustomerEditor from '@/components/customers/CustomerEditor';

export default function EditCustomerPage() {
  const params = useParams<{ id: string }>();
  return <CustomerEditor mode="edit" customerId={params.id} />;
}
