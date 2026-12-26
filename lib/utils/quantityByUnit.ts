/** Totals per unit, because kg, liters and pieces can't be added together. */
export function sumQuantityByUnit(rows: ReadonlyArray<{ unit: string; quantity: number }>) {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(row.unit, (totals.get(row.unit) ?? 0) + row.quantity);
  return Array.from(totals, ([unit, quantity]) => ({ unit, quantity }));
}
