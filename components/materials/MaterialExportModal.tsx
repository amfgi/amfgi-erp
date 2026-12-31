'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';

import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { useSingleFlight } from '@/hooks/useSingleFlight';
import { materialExportColumns, materialExportSheet, type WarehouseStock } from '@/lib/import-export/materialExport';
import { useCanViewMaterialCost } from '@/lib/permissions/useCanViewMaterialCost';
import { useLazyGetMaterialsForExportQuery } from '@/store/hooks';

async function loadWarehouseStock(): Promise<WarehouseStock> {
  const res = await fetch('/api/reports/inventory-by-warehouse', { cache: 'no-store' });
  const json = (await res.json()) as {
    error?: string;
    data?: {
      warehouseColumns?: Array<{ id: string; name: string }>;
      rows?: Array<{ materialId: string; qtyByWarehouseId: Record<string, number> }>;
    };
  };
  if (!res.ok || !json?.data) throw new Error(json?.error || 'Could not export low stock');
  return {
    warehouses: json.data.warehouseColumns ?? [],
    qtyByMaterial: new Map((json.data.rows ?? []).map((row) => [row.materialId, row.qtyByWarehouseId])),
  };
}

/** Lets the user pick the columns of the material file. Mount it only while it is open. */
export default function MaterialExportModal({ lowStockOnly, onClose }: { lowStockOnly: boolean; onClose: () => void }) {
  const showCost = useCanViewMaterialCost();
  const [fetchMaterials] = useLazyGetMaterialsForExportQuery();
  const excelExport = useSingleFlight();
  const columns = materialExportColumns({ lowStock: lowStockOnly, showCost });
  /** Columns taken out, so all are in the file at first. */
  const [leftOut, setLeftOut] = useState<string[]>([]);
  const picked = columns.filter((column) => !leftOut.includes(column.key));

  const toggle = (key: string) =>
    setLeftOut((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key]));

  const runExport = async () => {
    try {
      const [materials, stock] = await Promise.all([
        fetchMaterials(lowStockOnly ? { stock: 'low' } : undefined).unwrap(),
        picked.some((column) => column.stock) ? loadWarehouseStock() : undefined,
      ]);
      const book = XLSX.utils.book_new();
      const sheet = XLSX.utils.aoa_to_sheet(materialExportSheet(materials, picked, stock));
      XLSX.utils.book_append_sheet(book, sheet, lowStockOnly ? 'Low stock' : 'Materials');
      XLSX.writeFile(book, `${lowStockOnly ? 'low-stock' : 'materials'}-${new Date().toISOString().split('T')[0]}.xlsx`);
      toast.success(lowStockOnly ? 'Low stock exported' : 'Materials exported successfully');
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not export materials');
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={lowStockOnly ? 'Export low stock' : 'Export materials'}
      description="Choose the columns to keep in the Excel file."
      size="lg"
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={excelExport.pending}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => void excelExport.run(runExport)}
            loading={excelExport.pending}
            disabled={picked.length === 0}
          >
            Export Excel
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            {picked.length} of {columns.length} columns
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setLeftOut([])}>
              Select all
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setLeftOut(columns.map((column) => column.key))}>
              Clear all
            </Button>
          </div>
        </div>
        <div className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-2">
          {columns.map((column) => (
            <label key={column.key} className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                className="rounded border-border"
                checked={!leftOut.includes(column.key)}
                onChange={() => toggle(column.key)}
              />
              {column.label}
            </label>
          ))}
        </div>
        {leftOut.includes('materialId') ? (
          <p className="text-xs text-amber-800 dark:text-amber-200/90">
            Without Material ID, this file cannot be used in Import Excel to update materials.
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
