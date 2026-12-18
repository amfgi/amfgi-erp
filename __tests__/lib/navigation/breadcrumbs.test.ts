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
    expect(trail('/sales/proformas/form')).toEqual(['Dashboard', 'Sales', 'Proformas', 'New']);
    expect(buildBreadcrumbs('/sales/proformas/form', new URLSearchParams('id=pf-1')).map((crumb) => crumb.label)).toEqual(['Dashboard', 'Sales', 'Proformas', 'Edit']);
    expect(trail('/sales/invoices')).toEqual(['Dashboard', 'Sales', 'Invoices']);
    expect(trail('/sales/invoices/inv-1')).toEqual(['Dashboard', 'Sales', 'Invoices', 'Invoice']);
    expect(trail('/sales/invoices/form')).toEqual(['Dashboard', 'Sales', 'Invoices', 'New']);
    expect(buildBreadcrumbs('/sales/invoices/form', new URLSearchParams('id=inv-1')).map((crumb) => crumb.label)).toEqual(['Dashboard', 'Sales', 'Invoices', 'Invoice']);
  });
});
