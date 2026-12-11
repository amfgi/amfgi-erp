import { buildBreadcrumbs } from '@/lib/navigation/breadcrumbs';

function trail(path: string) {
  return buildBreadcrumbs(path).map((crumb) => crumb.label);
}

describe('breadcrumbs', () => {
  it('keeps an existing stock page', () => {
    expect(trail('/stock/materials')).toEqual(['Dashboard', 'Stock', 'Materials']);
  });

  it('shows accounting pages under Accounting', () => {
    expect(trail('/accounting/chart')).toEqual(['Dashboard', 'Accounting', 'Chart of accounts']);
    expect(trail('/accounting/vat')).toEqual(['Dashboard', 'Accounting', 'VAT']);
    expect(trail('/settings/accounts')).toEqual(['Dashboard', 'Accounting', 'Accounts type']);
    expect(buildBreadcrumbs('/accounting/vat')[1]?.link).toBe(false);
  });

  it('shows proformas and invoices under Sales', () => {
    expect(trail('/sales/proformas')).toEqual(['Dashboard', 'Sales', 'Proformas']);
    expect(trail('/sales/invoices')).toEqual(['Dashboard', 'Sales', 'Invoices']);
    expect(trail('/sales/invoices/inv-1')).toEqual(['Dashboard', 'Sales', 'Invoices', 'Invoice']);
  });
});
