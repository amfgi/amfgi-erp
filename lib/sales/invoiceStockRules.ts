/** What a sheet row says about stock: always take, never take, or (missing) go by the usual rule. */
export type StockChoice = 'take' | 'keep';

/**
 * The usual rule: an item leaves stock with the invoice only when it was not dispatched to a job before.
 * A part-billed line (percent below 100) is billed in stages, so it is left alone too.
 */
export function takesStockByRule(input: { hasJob: boolean; percent: number }): boolean {
  return !input.hasJob && input.percent >= 100;
}

/** Whether one linked line takes stock: the user's tick, or the usual rule when they left it alone. */
export function lineTakesStock(input: { materialId: string | null; takeStock: boolean | null; hasJob: boolean; percent: number }): boolean {
  if (!input.materialId) return false;
  return input.takeStock ?? takesStockByRule(input);
}

function clean(value: string) {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** The same text, whatever the case and spacing. */
export function sameWords(left: string, right: string): boolean {
  return clean(left) === clean(right);
}

/** A row stays linked to its material only while its first line still starts with the material's name. */
export function stillNamesMaterial(firstLine: string, materialName: string): boolean {
  const name = clean(materialName);
  return name.length > 0 && clean(firstLine).startsWith(name);
}

/** Sales by income account, in the order the lines come. A line without a material goes to the default sales account. */
export function salesByAccount(
  lines: Array<{ lineTotalFils: number; incomeAccountId: string | null }>,
  salesAccountId: string,
): Array<{ accountId: string; fils: number }> {
  const totals = new Map<string, number>();
  for (const line of lines) {
    const accountId = line.incomeAccountId ?? salesAccountId;
    totals.set(accountId, (totals.get(accountId) ?? 0) + line.lineTotalFils);
  }
  return [...totals].filter(([, fils]) => fils > 0).map(([accountId, fils]) => ({ accountId, fils }));
}
