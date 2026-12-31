import { Prisma } from '@prisma/client';
import {
  MATERIAL_HEADER_KINDS,
  MATERIAL_HEADER_LABELS,
  MATERIAL_STOCK_TYPES,
  type MaterialHeaderKind,
} from '@/lib/import-export/materialImportColumns';
import { minimumAboveSalePrice } from '@/lib/materials/minimumPrice';

export const MATERIAL_COLUMN_UPDATE_MAX_ROWS = 5000;
export const MATERIAL_COLUMN_UPDATE_APPLY_CHUNK = 50;

const UNIT_COST_PLACES = 4;
const SALE_PRICE_PLACES = 2;
const REORDER_LEVEL_PLACES = 3;
const OPENING_STOCK_PLACES = 3;

export type SheetCell = string | number | boolean | null;

export type CatalogMaterial = {
  id: string;
  name: string;
  description: string | null;
  unit: string;
  stockType: string;
  category: string | null;
  categoryId: string | null;
  warehouse: string | null;
  warehouseId: string | null;
  allowNegativeConsumption: boolean;
  assemblyUseDynamicCost: boolean;
  externalItemName: string | null;
  ids: string | null;
  unitCost: number | null;
  salePrice: number | null;
  minSalePrice: number | null;
  reorderLevel: number | null;
};

export type NamedRef = { id: string; name: string };

export type ColumnLookups = {
  units: NamedRef[];
  categories: NamedRef[];
  warehouses: NamedRef[];
  /** Stock Types already used by this company's materials, accepted besides the dropdown list. */
  stockTypes?: string[];
};

export type RefValue = { id: string | null; name: string | null };
export type RefTarget = { id: string; name: string };

type TextField = 'name' | 'description' | 'unit' | 'stockType' | 'externalItemName' | 'ids';
type BoolField = 'allowNegativeConsumption' | 'assemblyUseDynamicCost';
type NumberField = 'unitCost' | 'salePrice' | 'minSalePrice' | 'reorderLevel';
type RefField = 'category' | 'warehouse';

export type MaterialColumnChange =
  | { field: TextField; label: string; from: string | null; to: string }
  | { field: BoolField; label: string; from: boolean; to: boolean }
  | { field: NumberField; label: string; from: number | null; to: number }
  | { field: RefField; label: string; from: RefValue; to: RefTarget };

/** A row with no Material ID: created through the bulk create endpoint. */
export type NewMaterialRow = {
  name: string;
  description?: string;
  unit: string;
  stockType: string;
  category?: string;
  categoryId?: string;
  warehouse?: string;
  warehouseId?: string;
  allowNegativeConsumption?: boolean;
  assemblyUseDynamicCost?: boolean;
  externalItemName?: string;
  ids?: string;
  unitCost?: number;
  salePrice?: number;
  minSalePrice?: number;
  reorderLevel?: number;
  currentStock?: number;
};

export type ClassifiedMaterialRow = {
  rowNumber: number;
  materialId: string | null;
  itemName: string | null;
  status: 'new' | 'update' | 'unchanged' | 'skipped';
  reason: string | null;
  changes: MaterialColumnChange[];
  newMaterial: NewMaterialRow | null;
};

export type MaterialColumnClassification = {
  ok: boolean;
  fileError: string | null;
  unknownColumns: string[];
  ignoredColumns: string[];
  rows: ClassifiedMaterialRow[];
};

type HeaderKind = MaterialHeaderKind;

const HEADER_KINDS = MATERIAL_HEADER_KINDS;
const HEADER_LABELS = MATERIAL_HEADER_LABELS;

export const MATERIAL_TEXT_LIMITS = {
  name: 100,
  description: 500,
  stockType: 50,
  externalItemName: 100,
  ids: 2000,
  unit: 20,
} as const;

function headerKey(value: string) {
  return value.trim().toLowerCase();
}

export function isBlankCell(value: SheetCell | undefined) {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim().length === 0;
  return false;
}

function cellText(value: SheetCell | undefined) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

export function namesMatch(left: string, right: string) {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

function emptyText(value: string | null | undefined) {
  const trimmed = value?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

function scaleKey(value: number, places: number) {
  return new Prisma.Decimal(value)
    .toDecimalPlaces(places, Prisma.Decimal.ROUND_HALF_UP)
    .toFixed(places);
}

export function numbersMatch(left: number | null, right: number | null, places: number) {
  if (left === null || right === null) return left === right;
  if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
  return scaleKey(left, places) === scaleKey(right, places);
}

function roundNumber(value: number, places: number) {
  return Number(scaleKey(value, places));
}

function findByName(items: NamedRef[], name: string): NamedRef | 'ambiguous' | null {
  const exact = items.filter((item) => item.name === name);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return 'ambiguous';
  const folded = items.filter((item) => namesMatch(item.name, name));
  if (folded.length === 1) return folded[0];
  if (folded.length > 1) return 'ambiguous';
  return null;
}

export function allowedStockTypes(existing: string[] = []) {
  const list: string[] = [...MATERIAL_STOCK_TYPES];
  for (const type of existing) {
    if (type.trim() && !list.some((item) => namesMatch(item, type))) list.push(type.trim());
  }
  return list;
}

/** Returns the Stock Type spelled as saved (dropdown or already in use), or null when it is unknown. */
export function canonicalStockType(value: string, existing: string[] = []): string | null {
  return allowedStockTypes(existing).find((type) => namesMatch(type, value)) ?? null;
}

export function isDynamicAssembly(stockType: string, assemblyUseDynamicCost: boolean) {
  return stockType === 'Stock Assembly' && assemblyUseDynamicCost !== false;
}

function parseBoolean(value: SheetCell | undefined): boolean | 'blank' | 'invalid' {
  if (isBlankCell(value)) return 'blank';
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (value === 1) return true;
    if (value === 0) return false;
    return 'invalid';
  }
  const normalized = cellText(value).toLowerCase();
  if (['true', 'yes', 'y', '1', 'allowed'].includes(normalized)) return true;
  if (['false', 'no', 'n', '0', 'blocked'].includes(normalized)) return false;
  return 'invalid';
}

function parseNonNegative(value: SheetCell | undefined, places: number): number | 'blank' | 'invalid' {
  if (isBlankCell(value)) return 'blank';
  const numeric = typeof value === 'number' ? value : Number(cellText(value));
  if (!Number.isFinite(numeric) || numeric < 0) return 'invalid';
  return roundNumber(numeric, places);
}

function skipRow(
  rowNumber: number,
  materialId: string | null,
  itemName: string | null,
  reason: string
): ClassifiedMaterialRow {
  return {
    rowNumber,
    materialId,
    itemName,
    status: 'skipped',
    reason,
    changes: [],
    newMaterial: null,
  };
}

function resolveRef(
  label: string,
  items: NamedRef[],
  idColumn: boolean,
  nameColumn: boolean,
  idCell: SheetCell | undefined,
  nameCell: SheetCell | undefined,
  current: RefValue
): { ok: true; value: RefTarget | null } | { ok: false; reason: string } {
  let idText = idColumn && !isBlankCell(idCell) ? cellText(idCell) : '';
  let nameText = nameColumn && !isBlankCell(nameCell) ? cellText(nameCell) : '';
  if (!idText && !nameText) return { ok: true, value: null };

  // Cells still holding the saved value are not a change, even when the saved
  // name has no matching record (older materials keep only the category text).
  const idSame = !idText || idText === (current.id ?? '');
  const nameSame = !nameText || nameText === (current.name ?? '').trim();
  if ((current.id || current.name) && idSame && nameSame) return { ok: true, value: null };

  // A full exported file keeps both columns. When only one of them was edited,
  // the other still holds the saved value: follow the edited one.
  if (idText && nameText && current.id) {
    const idUnchanged = idText === current.id;
    const nameUnchanged = namesMatch(nameText, current.name ?? '');
    if (idUnchanged && !nameUnchanged) idText = '';
    else if (!idUnchanged && nameUnchanged) nameText = '';
  }

  if (idText) {
    const match = items.find((item) => item.id === idText);
    if (!match) return { ok: false, reason: `${label} not found` };
    if (nameText && !namesMatch(match.name, nameText)) {
      return { ok: false, reason: `${label} and ${label} ID do not match` };
    }
    return { ok: true, value: { id: match.id, name: match.name } };
  }

  const byName = findByName(items, nameText);
  if (byName === 'ambiguous') return { ok: false, reason: `More than one ${label} matches this name` };
  if (!byName) return { ok: false, reason: `${label} not found` };
  return { ok: true, value: { id: byName.id, name: byName.name } };
}

function sameRef(currentId: string | null, currentName: string | null, next: RefTarget) {
  return (currentId ?? null) === next.id && namesMatch(currentName ?? '', next.name);
}

/** Whether the material would have a minimum above its sale price once these changes are saved. */
export function minimumProblemAfter(material: CatalogMaterial, changes: MaterialColumnChange[]): string | null {
  const next = { stockType: material.stockType, salePrice: material.salePrice, minSalePrice: material.minSalePrice };
  let touched = false;
  for (const change of changes) {
    if (change.field === 'stockType') next.stockType = change.to;
    else if (change.field === 'salePrice' || change.field === 'minSalePrice') next[change.field] = change.to;
    else continue;
    touched = true;
  }
  return touched ? minimumAboveSalePrice(next) : null;
}

type ColumnIndex = (kind: HeaderKind) => number | undefined;

function classifyNewRow(
  row: SheetCell[],
  rowNumber: number,
  indexOf: ColumnIndex,
  lookups: ColumnLookups
): ClassifiedMaterialRow {
  const cell = (kind: HeaderKind) => {
    const column = indexOf(kind);
    return column === undefined ? null : row[column];
  };
  const text = (kind: HeaderKind) => (isBlankCell(cell(kind)) ? '' : cellText(cell(kind)));

  const name = text('itemName');
  if (!name) return skipRow(rowNumber, null, null, 'Item Name is blank. A row without Material ID creates a new material.');

  const reasons: string[] = [];
  if (name.length > MATERIAL_TEXT_LIMITS.name) reasons.push('Item Name is too long');

  const draft: NewMaterialRow = { name, unit: '', stockType: '' };

  const unitName = text('unit');
  if (!unitName) reasons.push('Unit is required for a new material');
  else {
    const unit = findByName(lookups.units, unitName);
    if (unit === 'ambiguous') reasons.push('More than one Unit matches this name');
    else if (!unit) reasons.push('Unit not found');
    else draft.unit = unit.name;
  }

  const stockTypeText = text('stockType');
  if (!stockTypeText) reasons.push('Stock Type is required for a new material');
  else {
    const stockType = canonicalStockType(stockTypeText, lookups.stockTypes);
    if (!stockType) reasons.push(`Stock Type must be one of: ${allowedStockTypes(lookups.stockTypes).join(', ')}`);
    else draft.stockType = stockType;
  }

  for (const field of ['description', 'externalItemName', 'ids'] as const) {
    const value = text(field);
    if (!value) continue;
    if (value.length > MATERIAL_TEXT_LIMITS[field]) reasons.push(`${HEADER_LABELS[field]} is too long`);
    else draft[field] = value;
  }

  const categoryId = text('categoryId');
  const categoryName = text('category');
  if (categoryId) {
    const match = lookups.categories.find((item) => item.id === categoryId);
    if (!match) reasons.push('Category not found');
    else if (categoryName && !namesMatch(match.name, categoryName)) reasons.push('Category and Category ID do not match');
    else {
      draft.categoryId = match.id;
      draft.category = match.name;
    }
  } else if (categoryName) {
    // Same as the old import: an unknown category name is created on save.
    const match = findByName(lookups.categories, categoryName);
    if (match === 'ambiguous') reasons.push('More than one Category matches this name');
    else draft.category = match ? match.name : categoryName;
  }

  const warehouse = resolveRef(
    'Warehouse',
    lookups.warehouses,
    indexOf('warehouseId') !== undefined,
    indexOf('warehouse') !== undefined,
    cell('warehouseId'),
    cell('warehouse'),
    { id: null, name: null }
  );
  if (!warehouse.ok) reasons.push(warehouse.reason);
  else if (warehouse.value) {
    draft.warehouseId = warehouse.value.id;
    draft.warehouse = warehouse.value.name;
  } else {
    // The database refuses a new material without a warehouse (company warehouse mode REQUIRED).
    reasons.push('Warehouse is required for a new material');
  }

  for (const field of ['allowNegativeConsumption', 'assemblyUseDynamicCost'] as const) {
    const parsed = parseBoolean(cell(field));
    if (parsed === 'blank') continue;
    if (parsed === 'invalid') reasons.push(`${HEADER_LABELS[field]} must be yes or no`);
    else draft[field] = parsed;
  }

  const numberFields = [
    ['unitCost', 'unitCost', UNIT_COST_PLACES],
    ['salePrice', 'salePrice', SALE_PRICE_PLACES],
    ['minSalePrice', 'minSalePrice', SALE_PRICE_PLACES],
    ['reorderLevel', 'reorderLevel', REORDER_LEVEL_PLACES],
    ['openingStock', 'currentStock', OPENING_STOCK_PLACES],
  ] as const;
  for (const [kind, key, places] of numberFields) {
    const parsed = parseNonNegative(cell(kind), places);
    if (parsed === 'blank') continue;
    if (parsed === 'invalid') reasons.push(`${HEADER_LABELS[kind]} must be a number zero or greater`);
    else draft[key] = parsed;
  }

  const minimumProblem = minimumAboveSalePrice({
    stockType: draft.stockType,
    salePrice: draft.salePrice ?? null,
    minSalePrice: draft.minSalePrice ?? null,
  });
  if (minimumProblem) reasons.push(minimumProblem);

  if (reasons.length > 0) return skipRow(rowNumber, null, name, reasons.join('; '));

  return {
    rowNumber,
    materialId: null,
    itemName: name,
    status: 'new',
    reason: null,
    changes: [],
    newMaterial: draft,
  };
}

function classifyExistingRow(
  row: SheetCell[],
  rowNumber: number,
  material: CatalogMaterial,
  indexOf: ColumnIndex,
  lookups: ColumnLookups,
  ignoredOpeningStock: () => void
): ClassifiedMaterialRow {
  const reasons: string[] = [];
  const changes: MaterialColumnChange[] = [];

  const pushText = (field: 'name' | 'description' | 'stockType' | 'externalItemName' | 'ids', kind: HeaderKind, current: string | null) => {
    const column = indexOf(kind);
    if (column === undefined) return;
    const cell = row[column];
    if (isBlankCell(cell)) return;
    let next = cellText(cell);
    const label = HEADER_LABELS[kind as Exclude<HeaderKind, 'ignore'>];
    if (next.length > MATERIAL_TEXT_LIMITS[field]) {
      reasons.push(`${label} is too long`);
      return;
    }
    if (field === 'stockType') {
      if (emptyText(current) === next) return;
      const canonical = canonicalStockType(next, lookups.stockTypes);
      if (!canonical) {
        reasons.push(`Stock Type must be one of: ${allowedStockTypes(lookups.stockTypes).join(', ')}`);
        return;
      }
      next = canonical;
    }
    if (emptyText(current) === next) return;
    changes.push({ field, label, from: emptyText(current), to: next });
  };

  pushText('name', 'itemName', material.name);
  pushText('description', 'description', material.description);
  pushText('stockType', 'stockType', material.stockType);
  pushText('externalItemName', 'externalItemName', material.externalItemName);
  pushText('ids', 'ids', material.ids);

  const unitColumn = indexOf('unit');
  if (unitColumn !== undefined && !isBlankCell(row[unitColumn])) {
    const nextName = cellText(row[unitColumn]);
    if (nextName.length > MATERIAL_TEXT_LIMITS.unit) {
      reasons.push('Unit is too long');
    } else if (!namesMatch(material.unit, nextName)) {
      const unit = findByName(lookups.units, nextName);
      if (unit === 'ambiguous') reasons.push('More than one Unit matches this name');
      else if (!unit) reasons.push('Unit not found');
      else changes.push({ field: 'unit', label: 'Unit', from: material.unit, to: unit.name });
    }
  }

  const pushBoolean = (field: BoolField, current: boolean) => {
    const column = indexOf(field);
    if (column === undefined) return;
    const parsed = parseBoolean(row[column]);
    if (parsed === 'blank') return;
    if (parsed === 'invalid') {
      reasons.push(`${HEADER_LABELS[field]} must be yes or no`);
      return;
    }
    if (parsed === current) return;
    changes.push({ field, label: HEADER_LABELS[field], from: current, to: parsed });
  };

  pushBoolean('allowNegativeConsumption', material.allowNegativeConsumption);
  pushBoolean('assemblyUseDynamicCost', material.assemblyUseDynamicCost);

  const pushNumber = (field: NumberField, current: number | null, places: number) => {
    const column = indexOf(field);
    if (column === undefined) return;
    const parsed = parseNonNegative(row[column], places);
    if (parsed === 'blank') return;
    if (parsed === 'invalid') {
      reasons.push(`${HEADER_LABELS[field]} must be a number zero or greater`);
      return;
    }
    if (numbersMatch(current, parsed, places)) return;
    changes.push({
      field,
      label: HEADER_LABELS[field],
      from: current === null ? null : roundNumber(current, places),
      to: parsed,
    });
  };

  pushNumber('unitCost', material.unitCost, UNIT_COST_PLACES);
  pushNumber('salePrice', material.salePrice, SALE_PRICE_PLACES);
  pushNumber('minSalePrice', material.minSalePrice, SALE_PRICE_PLACES);
  pushNumber('reorderLevel', material.reorderLevel, REORDER_LEVEL_PLACES);

  const pushRef = (
    field: RefField,
    label: string,
    items: NamedRef[],
    idKind: 'categoryId' | 'warehouseId',
    nameKind: 'category' | 'warehouse',
    currentId: string | null,
    currentName: string | null
  ) => {
    const idColumn = indexOf(idKind);
    const nameColumn = indexOf(nameKind);
    if (idColumn === undefined && nameColumn === undefined) return;
    const resolved = resolveRef(
      label,
      items,
      idColumn !== undefined,
      nameColumn !== undefined,
      idColumn === undefined ? null : row[idColumn],
      nameColumn === undefined ? null : row[nameColumn],
      { id: currentId, name: currentName }
    );
    if (!resolved.ok) {
      reasons.push(resolved.reason);
      return;
    }
    if (!resolved.value || sameRef(currentId, currentName, resolved.value)) return;
    changes.push({
      field,
      label,
      from: { id: currentId, name: emptyText(currentName) },
      to: resolved.value,
    });
  };

  pushRef('category', 'Category', lookups.categories, 'categoryId', 'category', material.categoryId, material.category);
  pushRef('warehouse', 'Warehouse', lookups.warehouses, 'warehouseId', 'warehouse', material.warehouseId, material.warehouse);

  const openingColumn = indexOf('openingStock');
  if (openingColumn !== undefined && !isBlankCell(row[openingColumn])) ignoredOpeningStock();

  // Unit Cost of a Stock Assembly that takes its cost from components is calculated, not typed.
  const unitCostChange = changes.find((change) => change.field === 'unitCost');
  if (unitCostChange) {
    const nextStockType = changes.find((change) => change.field === 'stockType')?.to;
    const nextDynamic = changes.find((change) => change.field === 'assemblyUseDynamicCost')?.to;
    if (
      isDynamicAssembly(
        typeof nextStockType === 'string' ? nextStockType : material.stockType,
        typeof nextDynamic === 'boolean' ? nextDynamic : material.assemblyUseDynamicCost
      )
    ) {
      reasons.push('Unit Cost of this Stock Assembly comes from its components and cannot be imported');
    }
  }

  const minimumProblem = minimumProblemAfter(material, changes);
  if (minimumProblem) reasons.push(minimumProblem);

  if (reasons.length > 0) return skipRow(rowNumber, material.id, material.name, reasons.join('; '));

  return {
    rowNumber,
    materialId: material.id,
    itemName: material.name,
    status: changes.length > 0 ? 'update' : 'unchanged',
    reason: null,
    changes,
    newMaterial: null,
  };
}

export function classifyMaterialColumnSheet(
  sheet: SheetCell[][],
  materials: CatalogMaterial[],
  lookups: ColumnLookups
): MaterialColumnClassification {
  const headerRow = sheet[0];
  if (!headerRow || headerRow.length === 0) {
    return {
      ok: false,
      fileError: 'The file has no header row.',
      unknownColumns: [],
      ignoredColumns: [],
      rows: [],
    };
  }

  const columns: Array<{ index: number; kind: HeaderKind; label: string } | null> = [];
  const unknownColumns: string[] = [];
  const ignoredColumns: string[] = [];
  const seen = new Set<HeaderKind>();

  headerRow.forEach((cell, index) => {
    const label = cellText(cell);
    if (!label) {
      columns.push(null);
      return;
    }
    const kind = HEADER_KINDS[headerKey(label)];
    if (!kind) {
      if (!unknownColumns.includes(label)) unknownColumns.push(label);
      columns.push(null);
      return;
    }
    if (kind === 'ignore') {
      if (!ignoredColumns.includes(label)) ignoredColumns.push(label);
      columns.push({ index, kind, label });
      return;
    }
    seen.add(kind);
    columns.push({ index, kind, label: HEADER_LABELS[kind] });
  });

  const duplicateLabels = [...seen]
    .filter((kind) => columns.filter((column) => column?.kind === kind).length > 1)
    .map((kind) => HEADER_LABELS[kind as Exclude<HeaderKind, 'ignore'>]);

  if (duplicateLabels.length > 0) {
    return {
      ok: false,
      fileError: `Column ${duplicateLabels.join(', ')} appears more than once.`,
      unknownColumns,
      ignoredColumns,
      rows: [],
    };
  }

  if (!seen.has('materialId') && !seen.has('itemName')) {
    return {
      ok: false,
      fileError: 'The file must include a Material ID column (to update) or an Item Name column (to create).',
      unknownColumns,
      ignoredColumns,
      rows: [],
    };
  }

  const dataRows = sheet.slice(1);
  const filledRows = dataRows.filter((row) => row.some((cell) => !isBlankCell(cell))).length;
  if (filledRows > MATERIAL_COLUMN_UPDATE_MAX_ROWS) {
    return {
      ok: false,
      fileError: `Too many rows. Maximum ${MATERIAL_COLUMN_UPDATE_MAX_ROWS}.`,
      unknownColumns,
      ignoredColumns,
      rows: [],
    };
  }

  const byId = new Map(materials.map((material) => [material.id, material]));
  const indexOf: ColumnIndex = (kind) => columns.find((column) => column?.kind === kind)?.index;
  const idColumn = indexOf('materialId');

  const rows: ClassifiedMaterialRow[] = [];
  let openingStockIgnored = false;

  dataRows.forEach((row, index) => {
    if (!row.some((cell) => !isBlankCell(cell))) return;
    const rowNumber = index + 2;
    const materialId = idColumn === undefined ? null : cellText(row[idColumn]) || null;

    if (!materialId) {
      rows.push(classifyNewRow(row, rowNumber, indexOf, lookups));
      return;
    }

    const material = byId.get(materialId);
    if (!material) {
      const itemName = cellText(row[indexOf('itemName') ?? -1]) || null;
      rows.push(skipRow(rowNumber, materialId, itemName, 'Material ID was not found'));
      return;
    }

    rows.push(
      classifyExistingRow(row, rowNumber, material, indexOf, lookups, () => {
        openingStockIgnored = true;
      })
    );
  });

  if (openingStockIgnored && !ignoredColumns.includes('Opening Stock')) ignoredColumns.push('Opening Stock');

  const idCounts = new Map<string, number>();
  for (const row of rows) {
    if (!row.materialId) continue;
    idCounts.set(row.materialId, (idCounts.get(row.materialId) ?? 0) + 1);
  }
  for (const row of rows) {
    if (row.materialId && (idCounts.get(row.materialId) ?? 0) > 1) {
      row.status = 'skipped';
      row.reason = 'Duplicate Material ID in this file';
      row.changes = [];
    }
  }

  // Item Names must stay unique: new rows and renames may not take a name already in use.
  const claimedName = (row: ClassifiedMaterialRow) => {
    if (row.status === 'new') return row.newMaterial?.name ?? null;
    if (row.status === 'update') {
      const rename = row.changes.find((change) => change.field === 'name');
      return rename && typeof rename.to === 'string' ? rename.to : null;
    }
    return null;
  };
  const claimCounts = new Map<string, number>();
  for (const row of rows) {
    const name = claimedName(row);
    if (name) claimCounts.set(name.toLowerCase(), (claimCounts.get(name.toLowerCase()) ?? 0) + 1);
  }
  for (const row of rows) {
    const name = claimedName(row);
    if (!name) continue;
    const key = name.toLowerCase();
    let reason: string | null = null;
    if ((claimCounts.get(key) ?? 0) > 1) {
      reason = 'Item Name is used by more than one row in this file';
    } else {
      const owner = materials.find((material) => material.name.toLowerCase() === key && material.id !== row.materialId);
      if (owner) {
        reason =
          row.status === 'new'
            ? 'A material with this Item Name already exists. Put its Material ID on the row to update it.'
            : 'Another material already uses this Item Name';
      }
    }
    if (reason) {
      row.status = 'skipped';
      row.reason = reason;
      row.changes = [];
      row.newMaterial = null;
    }
  }

  return {
    ok: true,
    fileError: null,
    unknownColumns,
    ignoredColumns,
    rows,
  };
}

export function partitionColumnChanges(material: CatalogMaterial, changes: MaterialColumnChange[]) {
  const writable: MaterialColumnChange[] = [];
  const drifted: MaterialColumnChange[] = [];

  for (const change of changes) {
    // Already saved (for example on a retry after a failed apply): nothing to write, nothing to report.
    if (toMatchesMaterial(material, change)) continue;
    if (!fromMatchesMaterial(material, change)) {
      drifted.push(change);
      continue;
    }
    writable.push(change);
  }

  return { writable, drifted };
}

function fromMatchesMaterial(material: CatalogMaterial, change: MaterialColumnChange) {
  switch (change.field) {
    case 'name':
      return emptyText(material.name) === change.from;
    case 'description':
      return emptyText(material.description) === change.from;
    case 'externalItemName':
      return emptyText(material.externalItemName) === change.from;
    case 'ids':
      return emptyText(material.ids) === change.from;
    case 'stockType':
      return emptyText(material.stockType) === change.from;
    case 'unit':
      return material.unit === change.from;
    case 'allowNegativeConsumption':
      return material.allowNegativeConsumption === change.from;
    case 'assemblyUseDynamicCost':
      return material.assemblyUseDynamicCost === change.from;
    case 'unitCost':
      return numbersMatch(material.unitCost, change.from, UNIT_COST_PLACES);
    case 'salePrice':
    case 'minSalePrice':
      return numbersMatch(material[change.field], change.from, SALE_PRICE_PLACES);
    case 'reorderLevel':
      return numbersMatch(material.reorderLevel, change.from, REORDER_LEVEL_PLACES);
    case 'category':
      return (material.categoryId ?? null) === change.from.id && emptyText(material.category) === change.from.name;
    case 'warehouse':
      return (material.warehouseId ?? null) === change.from.id && emptyText(material.warehouse) === change.from.name;
    default:
      return false;
  }
}

function toMatchesMaterial(material: CatalogMaterial, change: MaterialColumnChange) {
  switch (change.field) {
    case 'name':
      return emptyText(material.name) === change.to;
    case 'description':
      return emptyText(material.description) === change.to;
    case 'externalItemName':
      return emptyText(material.externalItemName) === change.to;
    case 'ids':
      return emptyText(material.ids) === change.to;
    case 'stockType':
      return emptyText(material.stockType) === change.to;
    case 'unit':
      return namesMatch(material.unit, change.to);
    case 'allowNegativeConsumption':
      return material.allowNegativeConsumption === change.to;
    case 'assemblyUseDynamicCost':
      return material.assemblyUseDynamicCost === change.to;
    case 'unitCost':
      return numbersMatch(material.unitCost, change.to, UNIT_COST_PLACES);
    case 'salePrice':
    case 'minSalePrice':
      return numbersMatch(material[change.field], change.to, SALE_PRICE_PLACES);
    case 'reorderLevel':
      return numbersMatch(material.reorderLevel, change.to, REORDER_LEVEL_PLACES);
    case 'category':
      return sameRef(material.categoryId, material.category, change.to);
    case 'warehouse':
      return sameRef(material.warehouseId, material.warehouse, change.to);
    default:
      return false;
  }
}
