'use client';

import { useCallback, useEffect, useState } from 'react';

import type { SheetSection, SheetSectionPlace } from '@/lib/sales/sheetSections';

async function readData<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.success) throw new Error(typeof body.error === 'string' ? body.error : 'Request failed');
  return body.data as T;
}

function sectionUrl(id: string) {
  return `/api/sales/sheet-sections/${encodeURIComponent(id)}`;
}

/** The company's saved sections for the proforma and invoice sheets, with save, rename and delete. */
export function useSheetSections(enabled: boolean) {
  const [sections, setSections] = useState<SheetSection[]>([]);

  const reload = useCallback(async () => {
    const data = await readData<SheetSection[]>(await fetch('/api/sales/sheet-sections', { cache: 'no-store' }));
    setSections(data);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch('/api/sales/sheet-sections', { cache: 'no-store' })
      .then((response) => readData<SheetSection[]>(response))
      .then((data) => {
        if (!cancelled) setSections(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const save = useCallback(async (name: string, content: { title: string; body: string; place: SheetSectionPlace }) => {
    const saved = await readData<SheetSection>(await fetch('/api/sales/sheet-sections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, ...content }),
    }));
    await reload();
    return saved;
  }, [reload]);

  const rename = useCallback(async (id: string, name: string) => {
    await readData<unknown>(await fetch(sectionUrl(id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }));
    await reload();
  }, [reload]);

  const setStoreData = useCallback(async (id: string, storeData: boolean) => {
    setSections((list) => list.map((entry) => (entry.id === id ? { ...entry, storeData } : entry)));
    try {
      await readData<unknown>(await fetch(`/api/sales/sheet-sections/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storeData }),
      }));
    } finally {
      await reload().catch(() => undefined);
    }
  }, [reload]);

  const remove = useCallback(async (id: string) => {
    await readData<unknown>(await fetch(sectionUrl(id), { method: 'DELETE' }));
    await reload();
  }, [reload]);

  return { sections, save, rename, remove, setStoreData };
}
