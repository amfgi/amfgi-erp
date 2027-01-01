import type { DocumentSection, DocumentTemplate, SectionCanvasRect } from '@/lib/types/documentTemplate';
import { contentHeightMm } from '@/lib/utils/canvasLayout';
import { LETTERHEAD_CLEAR_MM } from '@/lib/utils/companyLetterhead';

const LETTERHEAD_FIELD = 'company.letterheadUrl';

/** True for the A4 letterhead uploaded on the Company profile, false for the older banner links. */
export function isCompanyPad(letterheadUrl: string | null | undefined): boolean {
  return Boolean(letterheadUrl?.startsWith('/api/companies/'));
}

/** An image block that shows the company letterhead, not an image of its own. */
export function isCompanyLetterheadSection(section: DocumentSection): boolean {
  if ((section as { type?: string }).type === 'letterhead') {
    return !(section as unknown as { imageUrl?: string }).imageUrl?.trim();
  }
  if (section.type !== 'image' || section.imageUrl?.trim()) return false;
  const field = section.source === 'field' ? section.field?.trim() : '';
  if (field) return field === LETTERHEAD_FIELD;
  return !section.url?.trim() && section.useCompanyLetterheadFallback !== false;
}

/**
 * How the company letterhead is drawn on a format:
 * - `page`: the whole A4 pad behind an upright page
 * - `strip`: only the pad's header, inside the letterhead block of a landscape page
 * - `none`: no uploaded letterhead, no letterhead block, or a background of its own
 */
export function companyPadMode(
  template: DocumentTemplate,
  letterheadUrl: string | null | undefined,
): 'page' | 'strip' | 'none' {
  if (!isCompanyPad(letterheadUrl)) return 'none';
  const style = template.pageStyle;
  const field = style?.backgroundImageField?.trim();
  if (field ? field !== LETTERHEAD_FIELD : style?.backgroundImageUrl?.trim()) return 'none';
  if (!field && !template.sections.some(isCompanyLetterheadSection)) return 'none';
  return style?.pageOrientation === 'landscape' ? 'strip' : 'page';
}

/**
 * Keeps the text of a format inside the free area of the pad. The saved format is not changed.
 * The space of the letterhead block at the top is given to the pad's own header.
 *
 * Print moves the blocks up and uses real page margins, so every page starts below the header.
 * The builder preview keeps the blocks where they are saved (`keepRects`), and moves the margin
 * instead. Both put the text at the same place on the paper.
 */
export function fitTemplateToPad(template: DocumentTemplate, options?: { keepRects?: boolean }): DocumentTemplate {
  const margins = template.pageMargins;
  const rects = template.canvasRects;
  const headerIdx = template.sections.findIndex(isCompanyLetterheadSection);
  const headerRect = headerIdx >= 0 ? rects?.[headerIdx] : undefined;
  const shift =
    headerRect && margins.top + headerRect.yMm < LETTERHEAD_CLEAR_MM.top
      ? Math.min(LETTERHEAD_CLEAR_MM.top, headerRect.yMm + headerRect.heightMm)
      : 0;
  const top = shift > 0 ? LETTERHEAD_CLEAR_MM.top : Math.max(LETTERHEAD_CLEAR_MM.top, margins.top);
  const bottom = Math.max(LETTERHEAD_CLEAR_MM.bottom, margins.bottom);

  if (options?.keepRects) {
    return { ...template, pageMargins: { ...margins, top: top - shift, bottom } };
  }

  const pageMargins = { ...margins, top, bottom };
  const contentHeight = contentHeightMm(pageMargins, template.pageStyle);
  const fitted = rects?.map((rect, idx): SectionCanvasRect => {
    const section = template.sections[idx];
    // The pad draws the letterhead, so its block takes no space in the text
    if (section && isCompanyLetterheadSection(section)) return { ...rect, yMm: 0, heightMm: 0 };
    let yMm = Math.max(0, rect.yMm - shift);
    // Page footers stay whole above the pad's footer
    if (section?.pageAnchor === 'bottom' || (section?.repeatOnEveryPage && section.repeatRole === 'footer')) {
      yMm = Math.max(0, Math.min(yMm, contentHeight - rect.heightMm));
    }
    return { ...rect, yMm };
  });
  return { ...template, pageMargins, canvasRects: fitted };
}
