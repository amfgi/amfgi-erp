'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';

export function useVatRate() {
  const { data: session } = useSession();
  const companyId = session?.user?.activeCompanyId ?? '';
  const [hundredths, setHundredths] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  const reload = useCallback(async () => {
    const res = await fetch('/api/vat-rate', { cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    const next = json.data?.hundredths;
    if (!res.ok || typeof next !== 'number') {
      setFailed(true);
      setHundredths(null);
      return null;
    }
    setFailed(false);
    setHundredths(next);
    return next as number;
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void reload();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [companyId, reload]);

  return { hundredths, failed, reload };
}
