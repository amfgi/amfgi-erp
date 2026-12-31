import { useSession } from 'next-auth/react';

import { canViewMaterialCost } from '@/lib/permissions/materialCost';

/** Whether to draw cost columns and figures. The server leaves the numbers out by the same rule. */
export function useCanViewMaterialCost() {
  const user = useSession().data?.user;
  return user ? canViewMaterialCost((user.permissions ?? []) as string[], user.isSuperAdmin) : false;
}
