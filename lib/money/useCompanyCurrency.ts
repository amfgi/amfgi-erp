'use client';

import { useSession } from 'next-auth/react';

import { FALLBACK_CURRENCY } from '@/lib/money/currencies';

/** The default currency of the company chosen in the sidebar. */
export function useCompanyCurrency(): string {
  const { data: session } = useSession();
  return session?.user?.activeCompanyCurrency || FALLBACK_CURRENCY;
}
