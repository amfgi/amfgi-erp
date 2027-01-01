/** A company letterhead: one full A4 page image, printed behind the quotation and the LPO copy. */
export interface CompanyLetterhead {
  driveFileId: string;
  fileName: string;
  mimeType: string;
  uploadedAt: string;
}

export const LETTERHEAD_MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export const LETTERHEAD_MAX_BYTES = 5 * 1024 * 1024;

/** The sheet is A4 and the image is stretched to fill it, so another shape would look distorted. */
export const LETTERHEAD_PAGE_MM = { width: 210, height: 297 };

/** Space the sheet keeps free of text. QuotationSheet uses the same numbers as its page padding. */
export const LETTERHEAD_CLEAR_MM = { top: 40, side: 14, bottom: 26 };

/** The page number prints just above this height, so the footer artwork has to stay below it. */
export const LETTERHEAD_FOOTER_MM = 18;

/** A4 at 300 DPI and at 150 DPI. */
export const LETTERHEAD_BEST_PX = { width: 2480, height: 3508 };
export const LETTERHEAD_LOW_PX = { width: 1240, height: 1754 };

const RATIO_TOLERANCE = 0.02;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Reads `Company.operationalSettings.letterhead`. */
export function readCompanyLetterhead(operationalSettings: unknown): CompanyLetterhead | null {
  const letterhead = asRecord(asRecord(operationalSettings).letterhead);
  const driveFileId = typeof letterhead.driveFileId === 'string' ? letterhead.driveFileId.trim() : '';
  const mimeType = typeof letterhead.mimeType === 'string' ? letterhead.mimeType : '';
  if (!driveFileId || !(mimeType in LETTERHEAD_MIME_EXTENSIONS)) return null;
  return {
    driveFileId,
    mimeType,
    fileName: typeof letterhead.fileName === 'string' ? letterhead.fileName : '',
    uploadedAt: typeof letterhead.uploadedAt === 'string' ? letterhead.uploadedAt : '',
  };
}

export function writeCompanyLetterhead(
  operationalSettings: unknown,
  letterhead: CompanyLetterhead | null,
): Record<string, unknown> {
  const next = { ...asRecord(operationalSettings) };
  delete next.letterhead;
  return letterhead ? { ...next, letterhead } : next;
}

/**
 * Same-origin address of the letterhead image. The browser can draw it into the PDF, which it
 * cannot do reliably with a Google Drive link. `v` changes with every upload.
 */
export function companyLetterheadSrc(companyId: string, operationalSettings: unknown): string | null {
  const letterhead = readCompanyLetterhead(operationalSettings);
  if (!letterhead) return null;
  return `/api/companies/${encodeURIComponent(companyId)}/letterhead?v=${encodeURIComponent(letterhead.driveFileId)}`;
}

/** Letterhead for a sheet: the uploaded one, else the older `Company.letterheadUrl`. */
export function sheetLetterheadUrl(company: {
  id: string;
  letterheadUrl: string | null;
  operationalSettings: unknown;
}): string | null {
  return companyLetterheadSrc(company.id, company.operationalSettings) ?? company.letterheadUrl;
}

/** The company with `letterheadUrl` set to its own letterhead, for the print formats. */
export function withPrintLetterhead<T extends { id: string; letterheadUrl?: string | null }>(company: T): T {
  const operationalSettings = (company as { operationalSettings?: unknown }).operationalSettings;
  return {
    ...company,
    letterheadUrl:
      sheetLetterheadUrl({ id: company.id, letterheadUrl: company.letterheadUrl ?? null, operationalSettings }) ?? '',
  };
}

export function checkLetterheadSize(width: number, height: number): { error?: string; warning?: string } {
  const expected = LETTERHEAD_PAGE_MM.width / LETTERHEAD_PAGE_MM.height;
  if (!width || !height || Math.abs(width / height / expected - 1) > RATIO_TOLERANCE) {
    return {
      error: `This image is ${width} × ${height} px, which is not A4 portrait. Export the full page at 210 × 297 mm, for example ${LETTERHEAD_BEST_PX.width} × ${LETTERHEAD_BEST_PX.height} px.`,
    };
  }
  if (width < LETTERHEAD_LOW_PX.width) {
    return {
      warning: `This image is ${width} × ${height} px and may look soft in print. ${LETTERHEAD_BEST_PX.width} × ${LETTERHEAD_BEST_PX.height} px is best.`,
    };
  }
  return {};
}
