'use client';

import { useCallback, useEffect, useState } from 'react';

import type { LpoSavedTerms } from '@/lib/stock/lpoSavedTerms';

async function readData<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.success) throw new Error(typeof body.error === 'string' ? body.error : 'Request failed');
  return body.data as T;
}

const LIST_URL = '/api/stock/lpo-terms';
const itemUrl = (id: string) => `${LIST_URL}/${encodeURIComponent(id)}`;

/** The company's terms rows saved for later on the LPO sheet, with save, rename and delete. */
export function useLpoSavedTerms(enabled: boolean) {
  const [terms, setTerms] = useState<LpoSavedTerms[]>([]);

  const reload = useCallback(async () => {
    setTerms(await readData<LpoSavedTerms[]>(await fetch(LIST_URL, { cache: 'no-store' })));
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch(LIST_URL, { cache: 'no-store' })
      .then((response) => readData<LpoSavedTerms[]>(response))
      .then((data) => {
        if (!cancelled) setTerms(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const save = useCallback(async (name: string, content: { label: string; value: string }) => {
    await readData<LpoSavedTerms>(await fetch(LIST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, ...content }),
    }));
    await reload();
  }, [reload]);

  const rename = useCallback(async (id: string, name: string) => {
    await readData<unknown>(await fetch(itemUrl(id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }));
    await reload();
  }, [reload]);

  const remove = useCallback(async (id: string) => {
    await readData<unknown>(await fetch(itemUrl(id), { method: 'DELETE' }));
    await reload();
  }, [reload]);

  return { terms, save, rename, remove };
}
