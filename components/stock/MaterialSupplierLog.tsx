'use client';

import { useState } from 'react';
import Link from 'next/link';
import Modal from '@/components/ui/Modal';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/shadcn/table';
import { useCanViewMaterialCost } from '@/lib/permissions/useCanViewMaterialCost';
import { formatDate } from '@/lib/utils/formatters';
import { useGetMaterialSupplierLogQuery, type SupplierLogSupplier } from '@/store/hooks';

const VISIBLE_SUPPLIER_COUNT = 5;

function formatSupplyDate(value: string) {
  return formatDate(value);
}

function formatSupplyPrice(currencyCode: string, price: number, unit: string) {
  const amount = `${currencyCode} ${price.toFixed(2)}`;
  const trimmedUnit = unit.trim();
  return trimmedUnit ? `${amount} / ${trimmedUnit}` : amount;
}

function formatSupplyQuantity(quantity: number, unit: string) {
  const amount = `${Number(quantity)}`;
  const trimmedUnit = unit.trim();
  return trimmedUnit ? `${amount} ${trimmedUnit}` : amount;
}

function formatSupplyTotal(currencyCode: string, total: number) {
  return `${currencyCode} ${total.toFixed(2)}`;
}

function supplierKey(supplier: SupplierLogSupplier, index: number) {
  return supplier.supplierId ?? `name:${supplier.supplierName}:${index}`;
}

export function MaterialSupplierLog({
  materialId,
  materialName,
  unit,
  currencyCode,
}: {
  materialId: string;
  materialName: string;
  unit: string;
  currencyCode: string;
}) {
  const { data, isLoading, isError } = useGetMaterialSupplierLogQuery(materialId, {
    refetchOnMountOrArgChange: true,
  });
  const showCost = useCanViewMaterialCost();
  const columns = showCost ? 'sm:grid-cols-[minmax(0,1.4fr)_8rem_8rem_11rem]' : 'sm:grid-cols-[minmax(0,1.4fr)_8rem_8rem]';
  const [expanded, setExpanded] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);

  const suppliers = data?.suppliers ?? [];
  const visibleSuppliers = suppliers
    .map((supplier, index) => ({ supplier, index }))
    .filter((entry) => expanded || entry.index < VISIBLE_SUPPLIER_COUNT);
  const selected = suppliers.find((supplier, index) => supplierKey(supplier, index) === openKey) ?? null;

  return (
    <div>
      <h2 className="mb-2 text-sm font-semibold text-foreground">Suppliers</h2>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading supplier receipts…</p>
      ) : isError ? (
        <p className="text-sm text-muted-foreground">Could not load supplier receipts.</p>
      ) : suppliers.length === 0 ? (
        <p className="text-sm text-muted-foreground">No supplier receipts yet.</p>
      ) : (
        <div>
          <div className={`hidden pb-1 text-xs text-muted-foreground sm:grid ${columns} sm:gap-3`}>
            <span>Supplier</span>
            <span>Date</span>
            <span>Quantity</span>
            {showCost ? <span>Price</span> : null}
          </div>
          {visibleSuppliers.map(({ supplier, index }) => (
            <button
              key={supplierKey(supplier, index)}
              type="button"
              onClick={() => setOpenKey(supplierKey(supplier, index))}
              className={`grid w-full gap-1 border-t border-(--border-soft) py-2.5 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${columns} sm:items-center sm:gap-3`}
            >
              <span className="text-sm font-medium text-foreground">{supplier.supplierName}</span>
              <span className="text-xs text-muted-foreground sm:text-sm">{formatSupplyDate(supplier.lastSuppliedAt)}</span>
              <span className="text-sm text-foreground">
                {formatSupplyQuantity(supplier.lastQuantity, supplier.lastUnit || unit)}
              </span>
              {showCost ? (
                <span className="text-sm text-foreground">
                  {formatSupplyPrice(currencyCode, supplier.lastPrice, supplier.lastUnit || unit)}
                </span>
              ) : null}
            </button>
          ))}

          {suppliers.length > VISIBLE_SUPPLIER_COUNT ? (
            <button
              type="button"
              onClick={() => setExpanded((current) => !current)}
              className="text-sm font-medium text-primary underline underline-offset-2"
            >
              {expanded ? 'See less' : 'See more'}
            </button>
          ) : null}
        </div>
      )}

      <Modal
        isOpen={selected !== null}
        onClose={() => setOpenKey(null)}
        title={selected?.supplierName ?? ''}
        description={materialName}
        size="xl"
      >
        {selected && selected.supplies.length > 0 ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">Latest supplies</p>
            <div className="overflow-hidden rounded-xl border border-border">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50 hover:bg-muted/50">
                    <TableHead>Warehouse</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Quantity</TableHead>
                    {showCost ? <TableHead>Unit Price</TableHead> : null}
                    {showCost ? <TableHead>Total Price</TableHead> : null}
                    <TableHead>Receipt</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {selected.supplies.map((supply, index) => (
                    <TableRow key={`${supply.receiptNumber}-${supply.warehouseName ?? 'none'}-${supply.price}-${index}`}>
                      <TableCell className="font-medium">{supply.warehouseName?.trim() || '—'}</TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
                        {formatSupplyDate(supply.receivedDate)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {formatSupplyQuantity(supply.quantity, supply.unit || unit)}
                      </TableCell>
                      {showCost ? (
                        <>
                          <TableCell className="whitespace-nowrap tabular-nums">
                            {formatSupplyPrice(currencyCode, supply.price, supply.unit || unit)}
                          </TableCell>
                          <TableCell className="whitespace-nowrap tabular-nums">
                            {formatSupplyTotal(currencyCode, supply.totalCost)}
                          </TableCell>
                        </>
                      ) : null}
                      <TableCell className="whitespace-nowrap">
                        <Link
                          href={`/stock/goods-receipt/receive?view=${encodeURIComponent(supply.receiptNumber)}`}
                          className="font-medium text-primary underline underline-offset-2"
                        >
                          {supply.receiptNumber}
                        </Link>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No supplier receipts yet.</p>
        )}
      </Modal>
    </div>
  );
}
