'use client';

import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';

import { Button } from '@/components/ui/shadcn/button';
import { Card, CardContent } from '@/components/ui/shadcn/card';
import { Input } from '@/components/ui/shadcn/input';

export default function VatRatePage() {
  const [percent, setPercent] = useState('');
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/accounting/vat', { cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(json.error ?? 'Could not load VAT');
      return;
    }
    const next = String(json.data?.percent ?? '');
    setPercent(next);
    setDraft(next);
    setReady(true);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function startEdit() {
    setDraft(percent);
    setEditing(true);
  }

  function cancelEdit() {
    setDraft(percent);
    setEditing(false);
  }

  async function save() {
    setSaving(true);
    try {
      const res = await fetch('/api/accounting/vat', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ percent: draft }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error ?? 'Could not save VAT');
        return;
      }
      const next = String(json.data?.percent ?? draft);
      setPercent(next);
      setDraft(next);
      setEditing(false);
      toast.success('VAT saved');
    } catch {
      toast.error('Could not save VAT');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-xl p-4 md:p-6">
      <Card>
        <CardContent className="space-y-5 p-6">
          <div>
            <h1 className="text-xl font-semibold text-foreground">VAT</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              This rate is used when Include VAT is checked. Documents already posted keep their saved tax.
            </p>
          </div>
          {!ready ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : editing ? (
            <div className="space-y-3">
              <label className="block text-sm font-medium text-foreground">
                VAT percent
                <Input
                  className="mt-1.5 w-40"
                  inputMode="decimal"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  autoFocus
                />
              </label>
              <div className="flex gap-2">
                <Button type="button" disabled={saving} onClick={() => void save()}>
                  {saving ? 'Saving…' : 'Save'}
                </Button>
                <Button type="button" variant="outline" disabled={saving} onClick={cancelEdit}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-end justify-between gap-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Current rate</p>
                <p className="mt-1 text-3xl font-semibold tabular-nums text-foreground">{percent}%</p>
              </div>
              <Button type="button" variant="outline" onClick={startEdit}>
                Edit
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
