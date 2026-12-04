import type { Prisma, PrismaClient } from '@prisma/client';

import { ROLE_PRESETS } from '@/lib/permissions';

type RoleDb = PrismaClient | Prisma.TransactionClient;

export const ACCOUNTING_ROLE_SLUG = 'accounting';
export const ACCOUNTING_ROLE_NAME = 'Accounting';

/** Creates the Accounting role when that slug is missing. Does not change an existing role. */
export async function ensureAccountingRole(db: RoleDb): Promise<void> {
  const existing = await db.role.findFirst({ where: { slug: ACCOUNTING_ROLE_SLUG }, select: { id: true } });
  if (existing) return;
  try {
    await db.role.create({
      data: {
        name: ACCOUNTING_ROLE_NAME,
        slug: ACCOUNTING_ROLE_SLUG,
        permissions: ROLE_PRESETS.accounting,
        isSystem: false,
      },
    });
  } catch {
    const raced = await db.role.findFirst({ where: { slug: ACCOUNTING_ROLE_SLUG }, select: { id: true } });
    if (!raced) throw new Error('Could not create the Accounting role.');
  }
}
