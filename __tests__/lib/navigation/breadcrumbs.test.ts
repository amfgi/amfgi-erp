import { buildBreadcrumbs } from '@/lib/navigation/breadcrumbs';

function trail(path: string) {
  return buildBreadcrumbs(path).map((crumb) => crumb.label);
}

describe('breadcrumbs', () => {
  it('keeps an existing stock page', () => {
    expect(trail('/stock/materials')).toEqual(['Dashboard', 'Stock', 'Materials']);
  });

  it('shows accounting pages under Finance & Accounts', () => {
    expect(trail('/accounting/chart')).toEqual(['Dashboard', 'Finance & Accounts', 'Chart of accounts']);
    expect(trail('/accounting/vat')).toEqual(['Dashboard', 'Finance & Accounts', 'VAT']);
    expect(trail('/settings/accounts')).toEqual(['Dashboard', 'Settings', 'Finance & Accounts', 'Accounts Types']);
    expect(buildBreadcrumbs('/accounting/vat')[1]?.link).toBe(false);
  });

  it('follows the sidebar menu for moved pages', () => {
    expect(trail('/stock/dispatch')).toEqual(['Dashboard', 'Operations', 'Dispatch']);
    expect(trail('/stock/production-tracker')).toEqual(['Dashboard', 'Operations', 'Production Tracker']);
    expect(trail('/customers/jobs/job-1')).toEqual(['Dashboard', 'Operations', 'Jobs', 'Job']);
    expect(trail('/suppliers')).toEqual(['Dashboard', 'Purchase', 'Suppliers']);
    expect(trail('/hr/leave')).toEqual(['Dashboard', 'Human Resources', 'Leave Management']);
    expect(trail('/hr/settings/leave-types')).toEqual(['Dashboard', 'Settings', 'Human Resources', 'Leave Types']);
    expect(trail('/admin/users')).toEqual(['Dashboard', 'Settings', 'Administration', 'Users']);
    expect(buildBreadcrumbs('/stock/dispatch')[1]?.link).toBe(false);
  });

  it('shows proformas and invoices under Sales', () => {
    expect(trail('/sales/proformas')).toEqual(['Dashboard', 'Sales', 'Proforma Invoices']);
    expect(trail('/sales/proformas/form')).toEqual(['Dashboard', 'Sales', 'Proforma Invoices', 'New']);
    expect(buildBreadcrumbs('/sales/proformas/form', new URLSearchParams('id=pf-1')).map((crumb) => crumb.label)).toEqual(['Dashboard', 'Sales', 'Proforma Invoices', 'Edit']);
    expect(trail('/sales/invoices')).toEqual(['Dashboard', 'Sales', 'Invoices']);
    expect(trail('/sales/invoices/inv-1')).toEqual(['Dashboard', 'Sales', 'Invoices', 'Invoice']);
    expect(trail('/sales/invoices/form')).toEqual(['Dashboard', 'Sales', 'Invoices', 'New']);
    expect(buildBreadcrumbs('/sales/invoices/form', new URLSearchParams('id=inv-1')).map((crumb) => crumb.label)).toEqual(['Dashboard', 'Sales', 'Invoices', 'Invoice']);
  });
});
