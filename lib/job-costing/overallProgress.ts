type WeightedItem = { totalQuotedMaterialCost: number; progress?: { percentComplete?: number } | null };

/** Progress of the whole job in percent, each budget line weighted by its material budget. */
export function overallCostWeightedProgress(items: WeightedItem[]) {
  if (items.length === 0) return 0;
  const totalQuoted = items.reduce((sum, item) => sum + item.totalQuotedMaterialCost, 0);
  const share = (item: WeightedItem) => (totalQuoted > 0 ? item.totalQuotedMaterialCost / totalQuoted : 1 / items.length);
  return items.reduce((sum, item) => sum + share(item) * (item.progress?.percentComplete ?? 0), 0);
}
