'use client';

import { useParams } from 'next/navigation';
import MaterialEditor from '@/components/materials/MaterialEditor';

export default function EditMaterialPage() {
  const params = useParams<{ id: string }>();
  return <MaterialEditor key={params.id} mode="edit" materialId={params.id} />;
}
