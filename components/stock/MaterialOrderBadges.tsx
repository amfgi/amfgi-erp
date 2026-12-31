'use client';

import { Badge } from '@/components/ui/Badge';
import { useGetMaterialOrderStatusQuery } from '@/store/hooks';

/** Whether a material is on its way already: on a submitted LPO with goods still due, or on a draft. */
export default function MaterialOrderBadges({ materialId, unit }: { materialId: string; unit: string }) {
  const { data } = useGetMaterialOrderStatusQuery(undefined, { refetchOnMountOrArgChange: true });
  const due = data?.onOrder[materialId];
  const inDraft = data?.drafts.some((draft) => draft.materialIds.includes(materialId));
  return (
    <>
      {due ? (
        <span title={`Still to be received on ${due.lpoNumbers.join(', ')}`}>
          <Badge label={`On order: ${due.quantity.toLocaleString('en-US', { maximumFractionDigits: 3 })} ${unit}`} variant="blue" />
        </span>
      ) : null}
      {inDraft ? <Badge label="In draft" /> : null}
    </>
  );
}
