'use client';

import { useRef, useState } from 'react';
import toast from 'react-hot-toast';

import { Button } from '@/components/ui/shadcn/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/shadcn/card';
import {
  checkLetterheadSize,
  companyLetterheadSrc,
  LETTERHEAD_BEST_PX,
  LETTERHEAD_CLEAR_MM,
  LETTERHEAD_FOOTER_MM,
  LETTERHEAD_LOW_PX,
  LETTERHEAD_MAX_BYTES,
  LETTERHEAD_MIME_EXTENSIONS,
  LETTERHEAD_PAGE_MM,
  readCompanyLetterhead,
  writeCompanyLetterhead,
} from '@/lib/utils/companyLetterhead';
import { useAppDispatch } from '@/store/hooks';
import { appApi } from '@/store/api/appApi';

const { width: PAGE_WIDTH, height: PAGE_HEIGHT } = LETTERHEAD_PAGE_MM;
const { top, side, bottom } = LETTERHEAD_CLEAR_MM;

const REQUIREMENTS: Array<[string, string]> = [
  ['File type', 'JPG, PNG, or WebP image, up to 5 MB. Export a PDF or Word pad as an image first.'],
  ['Page size', `Full A4 portrait page, ${PAGE_WIDTH} × ${PAGE_HEIGHT} mm. Not only the logo or the header strip.`],
  [
    'Resolution',
    `Best ${LETTERHEAD_BEST_PX.width} × ${LETTERHEAD_BEST_PX.height} px (300 DPI). At least ${LETTERHEAD_LOW_PX.width} × ${LETTERHEAD_LOW_PX.height} px (150 DPI).`,
  ],
  ['Header', `Keep the logo and company name inside the top ${top} mm. The text starts below it.`],
  ['Footer', `Keep the address and phone line inside the bottom ${LETTERHEAD_FOOTER_MM} mm. The page number prints just above it.`],
  ['Sides', `The text keeps ${side} mm free on the left and right.`],
  ['Middle', 'Leave it white, or use a very light watermark. The text prints over it.'],
];

function imageSize(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: image.naturalWidth, height: image.naturalHeight });
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This file could not be read as an image'));
    };
    image.src = url;
  });
}

export function CompanyLetterheadCard({
  companyId,
  operationalSettings: savedSettings,
}: {
  companyId: string;
  operationalSettings: unknown;
}) {
  const dispatch = useAppDispatch();
  const inputRef = useRef<HTMLInputElement>(null);
  const [operationalSettings, setOperationalSettings] = useState(savedSettings);
  const [busy, setBusy] = useState<'upload' | 'remove' | null>(null);
  const [showGuide, setShowGuide] = useState(true);
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);

  const letterhead = readCompanyLetterhead(operationalSettings);
  const src = companyLetterheadSrc(companyId, operationalSettings);

  const applyResult = async (res: Response, fallback: string) => {
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success) throw new Error(json?.error || fallback);
    setOperationalSettings(writeCompanyLetterhead(operationalSettings, json.data.letterhead));
    dispatch(appApi.util.invalidateTags(['SalesQuery', 'LocalPurchaseOrder']));
  };

  const upload = async (file: File) => {
    try {
      setBusy('upload');
      if (!(file.type in LETTERHEAD_MIME_EXTENSIONS)) throw new Error('Only JPG, PNG, or WebP images are allowed');
      if (file.size > LETTERHEAD_MAX_BYTES) throw new Error('File size must not exceed 5 MB');
      const size = await imageSize(file);
      const { error, warning } = checkLetterheadSize(size.width, size.height);
      if (error) throw new Error(error);

      const body = new FormData();
      body.append('file', file);
      body.append('companyId', companyId);
      await applyResult(await fetch('/api/upload/letterhead', { method: 'POST', body }), 'Upload failed');
      toast.success('Letterhead saved');
      if (warning) toast(warning, { duration: 8000 });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed', { duration: 8000 });
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!window.confirm('Remove this letterhead? Documents will have a plain white background.')) return;
    try {
      setBusy('remove');
      await applyResult(
        await fetch(`/api/upload/letterhead?companyId=${encodeURIComponent(companyId)}`, { method: 'DELETE' }),
        'Could not remove the letterhead',
      );
      toast.success('Letterhead removed');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not remove the letterhead');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Letterhead</CardTitle>
        <CardDescription>
          The page printed behind this company&apos;s quotations, proformas, invoices, local purchase orders, warehouse
          transfers, delivery notes, and dispatch notes. Work schedules show its header. Other companies are not
          affected.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6 md:flex-row md:items-start">
        <div className="w-full max-w-[16rem] shrink-0 space-y-2">
          <div
            className="relative w-full overflow-hidden rounded-md border border-border bg-white"
            style={{ aspectRatio: `${PAGE_WIDTH} / ${PAGE_HEIGHT}` }}
          >
            {src ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={src}
                alt="Letterhead preview"
                className="absolute inset-0 h-full w-full object-fill"
                onError={() => setBrokenSrc(src)}
              />
            ) : null}
            {showGuide ? (
              <>
                <div
                  className="absolute flex items-center justify-center border border-dashed border-sky-600 bg-sky-500/10 text-xs font-medium text-sky-900"
                  style={{
                    top: `${(top / PAGE_HEIGHT) * 100}%`,
                    bottom: `${(bottom / PAGE_HEIGHT) * 100}%`,
                    left: `${(side / PAGE_WIDTH) * 100}%`,
                    right: `${(side / PAGE_WIDTH) * 100}%`,
                  }}
                >
                  Document text
                </div>
                <p
                  className="absolute inset-x-0 text-center text-[7px] leading-none text-sky-900"
                  style={{ bottom: `${(LETTERHEAD_FOOTER_MM / PAGE_HEIGHT) * 100}%` }}
                >
                  Page 1 of 1
                </p>
              </>
            ) : null}
          </div>
          <label className="flex cursor-pointer select-none items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={showGuide}
              onChange={(e) => setShowGuide(e.target.checked)}
              className="h-4 w-4 rounded border border-border"
            />
            Show text area
          </label>
          {src && brokenSrc === src ? (
            <p className="text-xs text-destructive">
              The letterhead could not be loaded from Google Drive. Check the connection in Settings &gt; Storage, or
              upload it again.
            </p>
          ) : null}
        </div>

        <div className="min-w-0 flex-1 space-y-4">
          <dl className="space-y-2 text-sm">
            {REQUIREMENTS.map(([label, text]) => (
              <div key={label} className="grid gap-x-3 sm:grid-cols-[6rem_1fr]">
                <dt className="font-medium text-foreground">{label}</dt>
                <dd className="text-muted-foreground">{text}</dd>
              </div>
            ))}
          </dl>

          <p className="text-xs text-muted-foreground">
            {letterhead
              ? `Current file: ${letterhead.fileName || 'letterhead'}. `
              : 'No letterhead uploaded for this company, so its documents have a plain white background. '}
            Files are stored in Google Drive, in this company&apos;s own folder, under Company / Letterhead.
          </p>

          <div className="flex flex-wrap gap-2">
            <input
              ref={inputRef}
              type="file"
              aria-label="Letterhead image"
              accept={Object.keys(LETTERHEAD_MIME_EXTENSIONS).join(',')}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void upload(file);
              }}
            />
            <Button type="button" size="sm" onClick={() => inputRef.current?.click()} disabled={busy !== null}>
              {busy === 'upload' ? 'Uploading…' : letterhead ? 'Replace letterhead' : 'Upload letterhead'}
            </Button>
            {letterhead ? (
              <Button type="button" size="sm" variant="outline" onClick={() => void remove()} disabled={busy !== null}>
                {busy === 'remove' ? 'Removing…' : 'Remove'}
              </Button>
            ) : null}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
