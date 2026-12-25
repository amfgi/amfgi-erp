'use client';

import { useParams } from 'next/navigation';

import MaterialProfileView from '@/components/materials/MaterialProfileView';

export default function MaterialDetailsPage() {
  const params = useParams();
  const id = params.id as string;
  return <MaterialProfileView key={id} materialId={id} />;
}
