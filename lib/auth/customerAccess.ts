import { P } from '@/lib/permissions';

type PermissionCheck = {
  isSuperAdmin: boolean;
  permissions: string[];
};

export function canViewCustomers({ isSuperAdmin, permissions }: PermissionCheck): boolean {
  return isSuperAdmin || permissions.includes(P.CUSTOMER_VIEW);
}

export function canCreateCustomers({ isSuperAdmin, permissions }: PermissionCheck): boolean {
  return isSuperAdmin || permissions.includes(P.CUSTOMER_CREATE);
}

export function canEditCustomers({ isSuperAdmin, permissions }: PermissionCheck): boolean {
  return isSuperAdmin || permissions.includes(P.CUSTOMER_EDIT);
}

export function canDeleteCustomers({ isSuperAdmin, permissions }: PermissionCheck): boolean {
  return isSuperAdmin || permissions.includes(P.CUSTOMER_DELETE);
}

export function canImportCustomers(session: PermissionCheck): boolean {
  return canCreateCustomers(session) || canEditCustomers(session);
}
