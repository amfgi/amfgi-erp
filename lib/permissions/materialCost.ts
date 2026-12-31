import { P } from '@/lib/permissions';

type PermList = string[];
type CostUser = { isSuperAdmin: boolean; permissions: PermList };

/**
 * Who sees what a material cost the company: unit cost, purchase prices, stock value and job material cost.
 * Material View alone shows quantities, the sale price and the minimum sale price only.
 */
export function canViewMaterialCost(perms: PermList, isSuperAdmin: boolean) {
  return (
    isSuperAdmin ||
    perms.includes(P.MATERIAL_CREATE) ||
    perms.includes(P.MATERIAL_EDIT) ||
    perms.includes(P.MATERIAL_DELETE) ||
    perms.some((key) => key.startsWith('transaction.'))
  );
}

/** Names that only ever hold a material cost. Names used for other things too are passed by the caller. */
const COST_KEYS = new Set([
  'unitCost',
  'averageCost',
  'totalCost',
  'lineCost',
  'netCost',
  'stockValue',
  'lastPrice',
  'lastPurchasePrice',
  'baseUnitCost',
  'customUnitCosts',
  'quotedUnitCost',
  'quotedCost',
  'costVariance',
  'expectedIssuedCost',
  'actualIssuedCost',
  'currentIssuedCost',
  'projectedIssuedCost',
  'estimatedQuotedCost',
  'costOverrun',
  'totalQuotedMaterialCost',
  'totalActualMaterialCost',
  'remainingQuotedMaterialCost',
  'completedQuotedMaterialCost',
  'estimatedNetValue',
]);

function isPlainObject(value: object) {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** The same data with every cost set to null. Dates and decimals pass through untouched. */
export function hideCosts<T>(value: T, extraKeys: readonly string[] = []): T {
  if (Array.isArray(value)) return value.map((item) => hideCosts(item, extraKeys)) as T;
  if (value === null || typeof value !== 'object' || !isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) =>
      COST_KEYS.has(key) || extraKeys.includes(key) ? [key, null] : [key, hideCosts(item, extraKeys)],
    ),
  ) as T;
}

/** What an API may send this user: everything, or the same data without the costs. */
export function costsFor<T>(user: CostUser, data: T, extraKeys: readonly string[] = []): T {
  return canViewMaterialCost(user.permissions ?? [], user.isSuperAdmin) ? data : hideCosts(data, extraKeys);
}

/** The material change log without its cost entries. A change that was only about the cost is left out. */
export function withoutCostChanges<T extends { changes: unknown }>(logs: T[]): T[] {
  return logs.flatMap((log) => {
    if (log.changes === null || typeof log.changes !== 'object' || Array.isArray(log.changes)) return [log];
    const entries = Object.entries(log.changes);
    const kept = entries.filter(([key]) => !/^unit\s*cost$/i.test(key));
    if (kept.length === 0 && entries.length > 0) return [];
    return [{ ...log, changes: Object.fromEntries(kept) }];
  });
}
