'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';

import { Button } from '@/components/ui/shadcn/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/shadcn/card';
import { Input } from '@/components/ui/shadcn/input';
import {
  DEFAULT_QUOTATION_COMPANY_INFO,
  readQuotationCompanyInfo,
  type QuotationSigner,
} from '@/lib/sales/quotationCompanyInfo';
import { appApi } from '@/store/api/appApi';
import { useAppDispatch } from '@/store/hooks';

const labelClass = 'text-[11px] font-medium uppercase tracking-wide text-muted-foreground';

const SIGNER_FIELDS: Array<{ key: keyof QuotationSigner; label: string; maxLength: number }> = [
  { key: 'name', label: 'Name', maxLength: 120 },
  { key: 'title', label: 'Job title', maxLength: 120 },
  { key: 'phone', label: 'Phone', maxLength: 50 },
  { key: 'email', label: 'Email', maxLength: 160 },
];

export function QuotationInfoCard({
  companyId,
  operationalSettings,
}: {
  companyId: string;
  operationalSettings: unknown;
}) {
  const dispatch = useAppDispatch();
  const saved = readQuotationCompanyInfo(operationalSettings);
  const [info, setInfo] = useState(saved ?? DEFAULT_QUOTATION_COMPANY_INFO);
  const [isSaved, setIsSaved] = useState(saved !== null);
  const [saving, setSaving] = useState(false);

  const onSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      const res = await fetch(`/api/companies/${companyId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operationalSettings: { quotationInfo: info } }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || 'Failed to save');
      setIsSaved(true);
      dispatch(appApi.util.invalidateTags(['SalesQuery', 'LocalPurchaseOrder']));
      toast.success('Quotation details saved');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Quotation details</CardTitle>
        <CardDescription>
          New quotations of this company start with these. New proformas, invoices, and local purchase orders use the TRN.
          Documents already saved keep what they have. A field left empty stays empty on the document.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSave} className="space-y-5">
          {isSaved ? null : (
            <p className="text-sm text-muted-foreground">
              Not saved for this company yet, so quotations use the default details shown here.
            </p>
          )}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <label htmlFor="quotation-company-name" className={labelClass}>
                Company name above the signatures
              </label>
              <Input
                id="quotation-company-name"
                value={info.companyName}
                maxLength={200}
                onChange={(e) => setInfo((prev) => ({ ...prev, companyName: e.target.value }))}
                disabled={saving}
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="quotation-trn" className={labelClass}>
                TRN
              </label>
              <Input
                id="quotation-trn"
                value={info.trn}
                maxLength={40}
                onChange={(e) => setInfo((prev) => ({ ...prev, trn: e.target.value }))}
                disabled={saving}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {(['left', 'right'] as const).map((side) => (
              <fieldset key={side} className="space-y-3 rounded-lg border border-border p-4">
                <legend className="px-1 text-sm font-medium text-foreground">
                  {side === 'left' ? 'Left signature' : 'Right signature'}
                </legend>
                {SIGNER_FIELDS.map((field) => (
                  <div key={field.key} className="space-y-2">
                    <label htmlFor={`quotation-${side}-${field.key}`} className={labelClass}>
                      {field.label}
                    </label>
                    <Input
                      id={`quotation-${side}-${field.key}`}
                      value={info[side][field.key]}
                      maxLength={field.maxLength}
                      onChange={(e) =>
                        setInfo((prev) => ({ ...prev, [side]: { ...prev[side], [field.key]: e.target.value } }))
                      }
                      disabled={saving}
                    />
                  </div>
                ))}
              </fieldset>
            ))}
          </div>

          <div className="flex justify-end border-t border-border pt-4">
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving…' : 'Save quotation details'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
