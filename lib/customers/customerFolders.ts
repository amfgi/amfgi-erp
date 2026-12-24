export const CUSTOMER_FOLDERS = [
  { key: 'trade_license', label: 'Trade license' },
  { key: 'trn', label: 'TRN / tax' },
  { key: 'contract', label: 'Contracts' },
  { key: 'lpo', label: 'LPO / purchase orders' },
  { key: 'invoice', label: 'Invoices and payments' },
  { key: 'other', label: 'Other' },
] as const;

export type CustomerFolderKey = (typeof CUSTOMER_FOLDERS)[number]['key'];

export const CUSTOMER_FOLDER_KEYS = CUSTOMER_FOLDERS.map((folder) => folder.key);

export function isCustomerFolder(value: string): value is CustomerFolderKey {
  return (CUSTOMER_FOLDER_KEYS as readonly string[]).includes(value);
}

export function customerFolderLabel(key: CustomerFolderKey): string {
  return CUSTOMER_FOLDERS.find((folder) => folder.key === key)?.label ?? key;
}

export function customerUploadCountError(count: number, maxCount: number): string | null {
  if (count <= 0) return 'Choose at least one file';
  if (count > maxCount) return `Upload at most ${maxCount} files at once`;
  return null;
}
