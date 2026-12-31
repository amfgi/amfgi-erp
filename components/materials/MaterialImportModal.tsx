'use client';

import { useCallback, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { Button } from '@/components/ui/shadcn/button';
import Modal from '@/components/ui/Modal';
import { runChunkedBulkImport } from '@/lib/import-export/chunkedBulkImport';
import type { ClassifiedMaterialRow, MaterialColumnClassification } from '@/lib/import-export/materialColumnUpdate';
import {
  MATERIAL_HEADER_LABELS,
  MATERIAL_STOCK_TYPES,
  materialHeaderKind,
  type MaterialFieldKind,
} from '@/lib/import-export/materialImportColumns';
import {
  useApplyMaterialColumnUpdateMutation,
  useBulkCreateMaterialsMutation,
  usePreviewMaterialColumnUpdateMutation,
} from '@/store/hooks';

const APPLY_CHUNK = 50;
const SKIP = '__skip__';

type Cell = string | number | boolean | null;

type Preview = MaterialColumnClassification & {
  summary: { new: number; update: number; unchanged: number; skipped: number };
};

type ApplyNote = { rowNumber: number; reason: string };

type Step = 'upload' | 'map' | 'review' | 'result';
type ReviewTab = 'new' | 'update' | 'unchanged' | 'skipped';

const FIELD_OPTIONS = (Object.keys(MATERIAL_HEADER_LABELS) as MaterialFieldKind[]).map((kind) => ({
  kind,
  label: MATERIAL_HEADER_LABELS[kind],
}));

function normalizeCell(value: unknown): Cell {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function rowHasContent(row: Cell[]) {
  return row.some((cell) => cell !== null && (typeof cell !== 'string' || cell.trim().length > 0));
}

function errorMessage(err: unknown, fallback = 'Could not import materials') {
  if (typeof err === 'object' && err !== null && 'data' in err) {
    const data = (err as { data?: { error?: unknown } }).data;
    if (typeof data?.error === 'string') return data.error;
  }
  return fallback;
}

function formatValue(value: unknown) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'object' && value !== null && 'name' in value) {
    const name = (value as { name?: string | null }).name;
    return name?.trim() ? name : '—';
  }
  return String(value);
}

function stockIgnored(columns: string[]) {
  return columns.some((column) => {
    const key = column.trim().toLowerCase();
    return key === 'opening stock' || key === 'total quantity';
  });
}

function downloadTemplate() {
  const instructionRows = [
    ['Field', 'Required', 'Instructions'],
    ['Material ID', 'For updates', 'Leave blank to create a new material. Keep the exported ID to update that material.'],
    ['Item Name', 'New rows', 'Required for a new material. On an existing row a different name renames the material.'],
    ['Description', 'No', 'Optional free-text note.'],
    ['Unit', 'New rows', 'Base stock unit that exists in the system, such as KG, PCS, MTR, or LTR.'],
    ['Stock Type', 'New rows', `One of: ${MATERIAL_STOCK_TYPES.join(', ')}, or a type your materials already use.`],
    ['Category', 'No', 'Category name. A new name is created for new materials.'],
    ['Category ID', 'No', 'Existing category ID from the system, if known.'],
    ['Warehouse', 'New rows', 'Default warehouse name. Must already exist. Required for a new material.'],
    ['Warehouse ID', 'No', 'Existing warehouse ID from the system, if known.'],
    ['Allow Negative Consumption', 'No', 'Use TRUE/FALSE, YES/NO, 1/0, or Allowed/Blocked.'],
    ['Assembly Use Dynamic Cost', 'No', 'For Stock Assembly rows only. TRUE = cost from components (default). FALSE = use Unit Cost directly.'],
    ['External Item Name', 'No', 'Optional external system item name.'],
    ['IDs', 'No', 'Codes, tags or numbers, one or many. Saved exactly as typed, for example: abcd, Abcd, GHGF'],
    ['Unit Cost', 'No', 'Numeric only. Example: 12.5'],
    ['Sale Price', 'No', 'Numeric only, before VAT, for one selling unit of the material. A new material is sold in its base unit.'],
    ['Minimum Sale Price', 'No', 'Numeric only. The lowest price allowed on proformas and invoices. Cannot be more than the Sale Price. 0 means no limit.'],
    ['Reorder Level', 'No', 'Numeric only. Example: 25'],
    ['Opening Stock', 'No', 'Numeric only. Only used for new materials.'],
    ['', '', 'A blank cell never changes a saved value.'],
  ];

  const templateRows = [
    {
      'Material ID': '',
      'Item Name': 'Fiberglass Mat 300gsm',
      Description: 'Sample import row',
      Unit: 'PCS',
      'Stock Type': 'Raw Material',
      Category: 'Fiberglass',
      'Category ID': '',
      Warehouse: 'Main Warehouse',
      'Warehouse ID': '',
      'Allow Negative Consumption': 'FALSE',
      'Assembly Use Dynamic Cost': 'TRUE',
      'External Item Name': 'FG-MAT-300',
      IDs: 'FGM300, fg-mat',
      'Unit Cost': 18.75,
      'Sale Price': 25,
      'Minimum Sale Price': 22,
      'Reorder Level': 50,
      'Opening Stock': 120,
    },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(instructionRows), 'Instructions');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(templateRows), 'Template');
  XLSX.writeFile(workbook, 'materials-import-template.xlsx');
}

export default function MaterialImportModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const [previewImport, { isLoading: isPreviewing }] = usePreviewMaterialColumnUpdateMutation();
  const [applyUpdate, { isLoading: isApplying }] = useApplyMaterialColumnUpdateMutation();
  const [bulkCreate, { isLoading: isCreating }] = useBulkCreateMaterialsMutation();
  const [step, setStep] = useState<Step>('upload');
  const [sheetRows, setSheetRows] = useState<Cell[][]>([]);
  const [unknownHeaders, setUnknownHeaders] = useState<Array<{ index: number; label: string }>>([]);
  const [mapping, setMapping] = useState<Record<number, string>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [tab, setTab] = useState<ReviewTab>('update');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{
    created: number;
    updated: number;
    skipped: number;
    notes: ApplyNote[];
  } | null>(null);
  const actionLock = useRef(false);

  const busy = isPreviewing || isApplying || isCreating;

  const reset = useCallback(() => {
    actionLock.current = false;
    setStep('upload');
    setSheetRows([]);
    setUnknownHeaders([]);
    setMapping({});
    setPreview(null);
    setTab('update');
    setProgress(null);
    setResult(null);
  }, []);

  const requestClose = () => {
    if (busy) return;
    if (actionLock.current && step !== 'result') return;
    reset();
    onClose();
  };

  const runPreview = async (rows: Cell[][]) => {
    const next = await previewImport({ rows }).unwrap();
    if (!next.ok) {
      toast.error(next.fileError || 'This file cannot be used');
      return;
    }
    setPreview(next);
    setTab(
      next.summary.update > 0
        ? 'update'
        : next.summary.new > 0
          ? 'new'
          : next.summary.skipped > 0
            ? 'skipped'
            : 'unchanged'
    );
    setStep('review');
  };

  const handleFile = async (file: File | undefined) => {
    if (!file || actionLock.current || busy) return;
    actionLock.current = true;
    try {
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: 'array' });
      const sheetName = workbook.SheetNames[0];
      const sheet = sheetName ? workbook.Sheets[sheetName] : undefined;
      if (!sheet) {
        toast.error('The file has no sheet');
        return;
      }
      const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true }) as unknown[][];
      const rows = matrix.map((row) => (Array.isArray(row) ? row.map((cell) => normalizeCell(cell)) : []));
      // Formatted but empty rows at the bottom of a sheet are not data.
      while (rows.length > 1 && !rowHasContent(rows[rows.length - 1])) rows.pop();
      if (rows.length === 0 || !rowHasContent(rows[0])) {
        toast.error('The file has no header row');
        return;
      }

      const unknown = rows[0]
        .map((cell, index) => ({ index, label: cell === null ? '' : String(cell).trim() }))
        .filter((header) => header.label && !materialHeaderKind(header.label));

      if (unknown.length > 0) {
        setSheetRows(rows);
        setUnknownHeaders(unknown);
        setMapping(Object.fromEntries(unknown.map((header) => [header.index, SKIP])));
        setStep('map');
        return;
      }

      await runPreview(rows);
    } catch (err: unknown) {
      toast.error(errorMessage(err));
    } finally {
      actionLock.current = false;
    }
  };

  const usedKinds = new Set<string>(
    (sheetRows[0] ?? [])
      .map((cell) => (cell === null ? undefined : materialHeaderKind(String(cell))))
      .filter((kind): kind is NonNullable<typeof kind> => Boolean(kind))
  );

  const handleMappedPreview = async () => {
    if (actionLock.current || busy) return;
    actionLock.current = true;
    try {
      const header = [...sheetRows[0]];
      for (const unknown of unknownHeaders) {
        const kind = mapping[unknown.index];
        header[unknown.index] =
          kind && kind !== SKIP ? MATERIAL_HEADER_LABELS[kind as MaterialFieldKind] : null;
      }
      await runPreview([header, ...sheetRows.slice(1)]);
    } catch (err: unknown) {
      toast.error(errorMessage(err));
    } finally {
      actionLock.current = false;
    }
  };

  const handleApply = async () => {
    if (actionLock.current || !preview || busy) return;
    const pendingUpdates = preview.rows.filter(
      (row): row is ClassifiedMaterialRow & { materialId: string; itemName: string } =>
        row.status === 'update' && Boolean(row.materialId) && Boolean(row.itemName)
    );
    const pendingNew = preview.rows.filter((row) => row.status === 'new' && row.newMaterial);
    const total = pendingUpdates.length + pendingNew.length;
    if (total === 0) return;
    actionLock.current = true;

    let created = 0;
    let updated = 0;
    let skipped = 0;
    const notes: ApplyNote[] = [];
    setProgress({ done: 0, total });

    try {
      if (pendingNew.length > 0) {
        const createResult = await runChunkedBulkImport(
          { newRows: pendingNew.map((row) => row.newMaterial), updateRows: [] },
          (chunk) => bulkCreate(chunk).unwrap(),
          { onProgress: (processed) => setProgress({ done: processed, total }) }
        );
        created = createResult.created;
      }

      for (let index = 0; index < pendingUpdates.length; index += APPLY_CHUNK) {
        const chunk = pendingUpdates.slice(index, index + APPLY_CHUNK);
        const response = await applyUpdate({
          rows: chunk.map((row) => ({
            rowNumber: row.rowNumber,
            materialId: row.materialId,
            itemName: row.itemName,
            changes: row.changes,
          })),
        }).unwrap();
        updated += response.updated;
        skipped += response.skipped;
        for (const row of response.results) {
          if (row.reason) notes.push({ rowNumber: row.rowNumber, reason: row.reason });
        }
        setProgress({ done: pendingNew.length + Math.min(index + chunk.length, pendingUpdates.length), total });
      }
      setResult({ created, updated, skipped, notes });
      setStep('result');
      toast.success(`Created ${created}, updated ${updated}`);
    } catch (err: unknown) {
      actionLock.current = false;
      setProgress(null);
      const done = created + updated;
      toast.error(
        done > 0
          ? `${errorMessage(err)} ${created} created and ${updated} updated before the error.`
          : errorMessage(err)
      );
    }
  };

  const newRows = preview?.rows.filter((row) => row.status === 'new') ?? [];
  const updateRows = preview?.rows.filter((row) => row.status === 'update') ?? [];
  const unchangedRows = preview?.rows.filter((row) => row.status === 'unchanged') ?? [];
  const skippedRows = preview?.rows.filter((row) => row.status === 'skipped') ?? [];
  const applyCount = newRows.length + updateRows.length;

  return (
    <Modal
      isOpen={isOpen}
      onClose={requestClose}
      title="Import materials"
      description="Rows with a Material ID update that material. Rows without one create a new material."
      size="xl"
    >
      {step === 'upload' ? (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <p className="text-sm text-muted-foreground">
              Upload the exported file after editing any cells, or a file with only Material ID and the columns to
              change. Only changed cells are saved. A blank cell is left as it is. Opening stock is only used for new
              materials.
            </p>
            <Button type="button" variant="secondary" size="sm" onClick={downloadTemplate}>
              Download Template
            </Button>
          </div>
          <label className="block cursor-pointer rounded-lg border border-dashed border-border px-6 py-8 text-center">
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                void handleFile(file);
              }}
            />
            <p className="font-medium text-foreground">{isPreviewing ? 'Reading file…' : 'Choose a file'}</p>
            <p className="mt-1 text-sm text-muted-foreground">Excel (.xlsx, .xls) or CSV</p>
          </label>
        </div>
      ) : null}

      {step === 'map' ? (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            These columns were not recognized. Choose the material field for each one, or skip it.
          </p>
          <div className="max-h-80 overflow-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/80 text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Excel column</th>
                  <th className="px-3 py-2">Map to</th>
                </tr>
              </thead>
              <tbody>
                {unknownHeaders.map((header) => {
                  const takenByOthers = new Set([
                    ...usedKinds,
                    ...Object.entries(mapping)
                      .filter(([index, kind]) => Number(index) !== header.index && kind !== SKIP)
                      .map(([, kind]) => kind),
                  ]);
                  return (
                    <tr key={header.index} className="border-t border-border">
                      <td className="px-3 py-2 font-medium">{header.label}</td>
                      <td className="px-3 py-2">
                        <select
                          className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                          value={mapping[header.index] ?? SKIP}
                          onChange={(event) =>
                            setMapping((prev) => ({ ...prev, [header.index]: event.target.value }))
                          }
                        >
                          <option value={SKIP}>Skip column</option>
                          {FIELD_OPTIONS.filter((option) => !takenByOthers.has(option.kind)).map((option) => (
                            <option key={option.kind} value={option.kind}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex gap-3">
            <Button type="button" variant="ghost" className="flex-1" disabled={busy} onClick={reset}>
              Back
            </Button>
            <Button
              type="button"
              className="flex-1"
              loading={isPreviewing}
              disabled={busy}
              onClick={() => void handleMappedPreview()}
            >
              Preview
            </Button>
          </div>
        </div>
      ) : null}

      {step === 'review' && preview ? (
        <div className="space-y-4">
          {stockIgnored(preview.ignoredColumns) ? (
            <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
              Opening stock was ignored for existing materials. On-hand stock was not changed.
            </p>
          ) : null}
          {preview.unknownColumns.length > 0 ? (
            <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
              These columns were not used: {preview.unknownColumns.join(', ')}.
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2 border-b border-border">
            {(
              [
                ['update', `Will update (${updateRows.length})`],
                ['new', `New (${newRows.length})`],
                ['unchanged', `Unchanged (${unchangedRows.length})`],
                ['skipped', `Skipped (${skippedRows.length})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`px-3 py-2 text-sm font-medium ${
                  tab === key ? 'border-b-2 border-primary text-foreground' : 'text-muted-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="max-h-80 overflow-auto rounded-md border border-border">
            {tab === 'update' ? (
              updateRows.length === 0 ? (
                <p className="px-3 py-8 text-center text-sm text-muted-foreground">No changes to apply.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-muted/80 text-left text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Item</th>
                      <th className="px-3 py-2">Changes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {updateRows.map((row) => (
                      <tr key={row.rowNumber} className="border-t border-border">
                        <td className="px-3 py-2 tabular-nums text-muted-foreground">{row.rowNumber}</td>
                        <td className="px-3 py-2 font-medium">{row.itemName}</td>
                        <td className="px-3 py-2">
                          {row.changes.map((change) => (
                            <div key={change.field}>
                              {change.label}: {formatValue(change.from)} → {formatValue(change.to)}
                            </div>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            ) : null}

            {tab === 'new' ? (
              newRows.length === 0 ? (
                <p className="px-3 py-8 text-center text-sm text-muted-foreground">No new materials.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-muted/80 text-left text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Item</th>
                      <th className="px-3 py-2">Unit</th>
                      <th className="px-3 py-2">Stock Type</th>
                      <th className="px-3 py-2">Category</th>
                      <th className="px-3 py-2">IDs</th>
                      <th className="px-3 py-2">Sale Price</th>
                      <th className="px-3 py-2">Minimum Sale Price</th>
                      <th className="px-3 py-2">Opening Stock</th>
                    </tr>
                  </thead>
                  <tbody>
                    {newRows.map((row) => (
                      <tr key={row.rowNumber} className="border-t border-border">
                        <td className="px-3 py-2 tabular-nums text-muted-foreground">{row.rowNumber}</td>
                        <td className="px-3 py-2 font-medium">{row.newMaterial?.name}</td>
                        <td className="px-3 py-2">{row.newMaterial?.unit}</td>
                        <td className="px-3 py-2">{row.newMaterial?.stockType}</td>
                        <td className="px-3 py-2">{formatValue(row.newMaterial?.category)}</td>
                        <td className="px-3 py-2">{formatValue(row.newMaterial?.ids)}</td>
                        <td className="px-3 py-2 tabular-nums">{formatValue(row.newMaterial?.salePrice)}</td>
                        <td className="px-3 py-2 tabular-nums">{formatValue(row.newMaterial?.minSalePrice)}</td>
                        <td className="px-3 py-2 tabular-nums">{formatValue(row.newMaterial?.currentStock)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            ) : null}

            {tab === 'unchanged' ? (
              unchangedRows.length === 0 ? (
                <p className="px-3 py-8 text-center text-sm text-muted-foreground">No unchanged rows.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-muted/80 text-left text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Item</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unchangedRows.map((row) => (
                      <tr key={row.rowNumber} className="border-t border-border">
                        <td className="px-3 py-2 tabular-nums text-muted-foreground">{row.rowNumber}</td>
                        <td className="px-3 py-2">{row.itemName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            ) : null}

            {tab === 'skipped' ? (
              skippedRows.length === 0 ? (
                <p className="px-3 py-8 text-center text-sm text-muted-foreground">No skipped rows.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-muted/80 text-left text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Item</th>
                      <th className="px-3 py-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {skippedRows.map((row) => (
                      <tr key={`${row.rowNumber}-${row.materialId ?? 'blank'}`} className="border-t border-border">
                        <td className="px-3 py-2 tabular-nums text-muted-foreground">{row.rowNumber}</td>
                        <td className="px-3 py-2">{row.itemName || '—'}</td>
                        <td className="px-3 py-2 text-muted-foreground">{row.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            ) : null}
          </div>

          {progress ? (
            <p className="text-sm text-muted-foreground">
              Saving {progress.done} / {progress.total}…
            </p>
          ) : null}

          <div className="flex gap-3">
            <Button type="button" variant="ghost" className="flex-1" disabled={busy || progress !== null} onClick={reset}>
              Back
            </Button>
            <Button
              type="button"
              className="flex-1"
              loading={isApplying || isCreating || progress !== null}
              disabled={busy || applyCount === 0}
              onClick={() => void handleApply()}
            >
              {isApplying || isCreating || progress
                ? 'Saving…'
                : `Apply ${applyCount} row${applyCount === 1 ? '' : 's'}`}
            </Button>
          </div>
        </div>
      ) : null}

      {step === 'result' && result ? (
        <div className="space-y-4">
          <p className="text-sm text-foreground">
            Created {result.created}. Updated {result.updated}. Skipped {result.skipped}.
          </p>
          {result.notes.length > 0 ? (
            <ul className="max-h-64 space-y-1 overflow-auto text-sm text-muted-foreground">
              {result.notes.map((note) => (
                <li key={`${note.rowNumber}-${note.reason}`}>
                  Row {note.rowNumber}: {note.reason}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Every reviewed row was saved.</p>
          )}
          <Button type="button" onClick={requestClose}>
            Close
          </Button>
        </div>
      ) : null}
    </Modal>
  );
}
