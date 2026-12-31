'use client';

import Link from 'next/link';

import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { useCanViewMaterialCost } from '@/lib/permissions/useCanViewMaterialCost';
import { listMaterialSupplies, type MaterialSupply } from '@/lib/stock/materialSupplierLog';
import { formatDate } from '@/lib/utils/formatters';
import { useGetMaterialSupplyHistoryQuery } from '@/store/hooks';

type MaterialSummary = {
  id: string;
  name: string;
  unit: string;
  currentStock: number;
  reorderLevel?: number | null;
};

const ROW_GRID = 'sm:grid sm:items-center sm:gap-3';
const COLUMNS = 'sm:grid-cols-[minmax(0,1.6fr)_6.5rem_minmax(0,1fr)_minmax(0,1.2fr)]';
const COLUMNS_WITHOUT_PRICE = 'sm:grid-cols-[minmax(0,1.6fr)_6.5rem_minmax(0,1fr)]';
const COLUMNS_WITH_ORDER = 'sm:grid-cols-[minmax(0,1.6fr)_6rem_minmax(0,1fr)_minmax(0,1.2fr)_4rem]';

function formatQuantity(value: number, unit: string) {
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(value)} ${unit}`.trim();
}

function formatMoney(value: number, currencyCode: string) {
  return `${currencyCode} ${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function Figure({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-muted/30 px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={`mt-0.5 break-words text-sm font-semibold tabular-nums ${warn ? 'text-amber-700 dark:text-amber-300' : 'text-foreground'}`}>
        {value}
      </dd>
    </div>
  );
}

/** Who supplied one material, how much and at what price, latest first. */
export default function MaterialSupplyHistoryModal({
  material,
  onClose,
  onOrder,
}: {
  material: MaterialSummary | null;
  onClose: () => void;
  /** Orders again from the supplier of a row, at its price. Without it the rows have no Order button. */
  onOrder?: (supply: MaterialSupply) => void;
}) {
  const currencyCode = useCompanyCurrency();
  const showCost = useCanViewMaterialCost();
  const { currentData, isFetching, isError } = useGetMaterialSupplyHistoryQuery(material?.id ?? '', {
    skip: !material,
    refetchOnMountOrArgChange: true,
  });
  if (!material) return null;

  const columns = !showCost ? COLUMNS_WITHOUT_PRICE : onOrder ? COLUMNS_WITH_ORDER : COLUMNS;
  const supplies = listMaterialSupplies(currentData?.suppliers ?? []);
  const isLow = typeof material.reorderLevel === 'number' && material.currentStock <= material.reorderLevel;

  return (
    <Modal isOpen onClose={onClose} title={material.name} description="Supplier history, latest first" size="lg">
      <dl className="grid grid-cols-2 gap-2">
        <Figure label="In stock" value={formatQuantity(material.currentStock, material.unit)} warn={isLow} />
        <Figure
          label="Reorder level"
          value={typeof material.reorderLevel === 'number' ? formatQuantity(material.reorderLevel, material.unit) : 'Not set'}
        />
      </dl>

      <div className="mt-4">
        {isError ? (
          <p className="text-sm text-destructive">Could not load the supplier history.</p>
        ) : !currentData ? (
          <p className="text-sm text-muted-foreground">{isFetching ? 'Loading supplier history…' : ''}</p>
        ) : supplies.length === 0 ? (
          <p className="text-sm text-muted-foreground">No goods received from a supplier yet.</p>
        ) : (
          <>
            <div className={`hidden pb-1.5 text-xs text-muted-foreground ${ROW_GRID} ${columns}`}>
              <span>Supplier</span>
              <span>Date</span>
              <span className="text-right">Quantity</span>
              {showCost ? <span className="text-right">Price</span> : null}
            </div>
            <ul>
              {supplies.map((supply, index) => {
                const unit = supply.unit?.trim() || material.unit;
                return (
                  <li
                    key={`${supply.receiptNumber}-${index}`}
                    className={`flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-t border-border py-2.5 text-sm ${ROW_GRID} ${columns}`}
                  >
                    <div className="w-full min-w-0 sm:w-auto">
                      <p className="break-words font-medium text-foreground">{supply.supplierName}</p>
                      <Link
                        href={`/stock/goods-receipt/receive?view=${encodeURIComponent(supply.receiptNumber)}`}
                        className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                      >
                        {supply.receiptNumber}
                      </Link>
                    </div>
                    <span className="whitespace-nowrap tabular-nums text-muted-foreground">{formatDate(supply.receivedDate)}</span>
                    <span className="tabular-nums text-foreground sm:text-right">{formatQuantity(supply.quantity, unit)}</span>
                    {showCost ? (
                      <span className="tabular-nums sm:text-right">
                        <span className="font-semibold text-foreground">{formatMoney(supply.price, currencyCode)}</span>
                        <span className="text-muted-foreground"> / {unit}</span>
                      </span>
                    ) : null}
                    {onOrder && supply.supplierId ? (
                      <Button type="button" variant="outline" size="sm" className="h-7 px-2" onClick={() => onOrder(supply)}>Order</Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </Modal>
  );
}
