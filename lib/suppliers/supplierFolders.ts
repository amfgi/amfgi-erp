export const SUPPLIER_FOLDERS = [
  { key: 'trade_license', label: 'Trade license' },
  { key: 'trn', label: 'TRN / tax' },
  { key: 'contract', label: 'Contracts' },
  { key: 'quotation', label: 'Quotations' },
  { key: 'invoice', label: 'Invoices and bills' },
  { key: 'other', label: 'Other' },
] as const;

export type SupplierFolderKey = (typeof SUPPLIER_FOLDERS)[number]['key'];

export const SUPPLIER_FOLDER_KEYS = SUPPLIER_FOLDERS.map((folder) => folder.key);

export function isSupplierFolder(value: string): value is SupplierFolderKey {
  return (SUPPLIER_FOLDER_KEYS as readonly string[]).includes(value);
}

export function supplierFolderLabel(key: SupplierFolderKey): string {
  return SUPPLIER_FOLDERS.find((folder) => folder.key === key)?.label ?? key;
}

export function supplierUploadCountError(count: number, maxCount: number): string | null {
  if (count <= 0) return 'Choose at least one file';
  if (count > maxCount) return `Upload at most ${maxCount} files at once`;
  return null;
}
