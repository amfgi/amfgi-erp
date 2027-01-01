import { decimalToNumberOrZero } from '@/lib/utils/decimal';

type JobMaterialMovement = {
  type: string;
  materialId: string;
  quantity: unknown;
  totalCost: unknown;
  material: { name: string; unit: string };
  batchesUsed: Array<{ costAmount: unknown }>;
};

export type JobMaterialSummaryRow = {
  materialId: string;
  materialName: string;
  unit: string;
  dispatched: number;
  returned: number;
  netConsumed: number;
  availableToReturn: number;
  /** Cost of what was dispatched less what came back, from the cost saved on each entry as in Job profitability. */
  netCost: number;
};

/** One row per material dispatched to a job or returned from it. */
export function jobMaterialSummary(movements: JobMaterialMovement[]): JobMaterialSummaryRow[] {
  const byMaterial = new Map<string, JobMaterialSummaryRow>();
  for (const movement of movements) {
    const row = byMaterial.get(movement.materialId) ?? {
      materialId: movement.materialId,
      materialName: movement.material.name,
      unit: movement.material.unit,
      dispatched: 0,
      returned: 0,
      netConsumed: 0,
      availableToReturn: 0,
      netCost: 0,
    };
    const quantity = decimalToNumberOrZero(movement.quantity);
    const cost = movement.batchesUsed.length > 0
      ? movement.batchesUsed.reduce((sum, batch) => sum + decimalToNumberOrZero(batch.costAmount), 0)
      : decimalToNumberOrZero(movement.totalCost);

    if (movement.type === 'STOCK_OUT') {
      row.dispatched += quantity;
      row.netCost += cost;
    } else if (movement.type === 'RETURN') {
      row.returned += quantity;
      row.netCost -= cost;
    }
    row.netConsumed = row.dispatched - row.returned;
    row.availableToReturn = row.dispatched - row.returned;
    byMaterial.set(movement.materialId, row);
  }
  return [...byMaterial.values()].sort((a, b) => a.materialName.localeCompare(b.materialName));
}
