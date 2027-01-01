import { companyPadMode, fitTemplateToPad, isCompanyLetterheadSection } from '@/lib/print/printLetterhead';
import type { DocumentTemplate } from '@/lib/types/documentTemplate';
import { withPrintLetterhead } from '@/lib/utils/companyLetterhead';
import { setDefaultDocumentTemplate } from '@/lib/utils/companyPrintTemplates';
import {
  DEFAULT_DELIVERY_NOTE,
  DEFAULT_DISPATCH_NOTE,
  createWorkScheduleTemplateDraft,
} from '@/lib/utils/documentDefaults';
import { companySeedPrintTemplates } from '@/scripts/seed-print-templates';

const PAD = '/api/companies/a/letterhead?v=drive-a';

function company(id: string, driveFileId?: string) {
  const letterhead = { driveFileId, mimeType: 'image/png', fileName: 'pad.png', uploadedAt: '2026-12-31T00:00:00.000Z' };
  return { id, letterheadUrl: null as string | null, operationalSettings: driveFileId ? { letterhead } : {} };
}

describe('company letterhead on print formats', () => {
  it('gives each company only its own letterhead', () => {
    expect(withPrintLetterhead(company('a', 'drive-a')).letterheadUrl).toBe(PAD);
    expect(withPrintLetterhead(company('b', 'drive-b')).letterheadUrl).toBe('/api/companies/b/letterhead?v=drive-b');
    expect(withPrintLetterhead(company('c')).letterheadUrl).toBe('');
  });

  it('picks how the pad is drawn', () => {
    expect(companyPadMode(DEFAULT_DELIVERY_NOTE, PAD)).toBe('page');
    expect(companyPadMode(DEFAULT_DISPATCH_NOTE, PAD)).toBe('page');
    expect(companyPadMode(createWorkScheduleTemplateDraft('w'), PAD)).toBe('strip');
    expect(companyPadMode(DEFAULT_DELIVERY_NOTE, '')).toBe('none');

    const ownBackground: DocumentTemplate = {
      ...DEFAULT_DELIVERY_NOTE,
      pageStyle: { ...DEFAULT_DELIVERY_NOTE.pageStyle, backgroundImageUrl: 'https://example.com/own.png' },
    };
    expect(companyPadMode(ownBackground, PAD)).toBe('none');

    const withoutBlock = { ...DEFAULT_DELIVERY_NOTE, sections: DEFAULT_DELIVERY_NOTE.sections.slice(1) };
    expect(companyPadMode(withoutBlock, PAD)).toBe('none');
  });

  const deliveryNotes = companySeedPrintTemplates.filter((t) => t.itemType === 'delivery-note');

  it('has delivery note formats to check', () => {
    expect(deliveryNotes.length).toBeGreaterThan(0);
  });

  it.each(deliveryNotes.map((t) => [t.name, t] as const))('keeps the text of "%s" in the free area', (_name, template) => {
    const before = JSON.stringify(template);
    const print = fitTemplateToPad(template);
    const preview = fitTemplateToPad(template, { keepRects: true });
    expect(JSON.stringify(template)).toBe(before);

    expect(print.pageMargins.top).toBeGreaterThanOrEqual(40);
    expect(print.pageMargins.bottom).toBeGreaterThanOrEqual(26);

    let compared = 0;
    template.sections.forEach((section, idx) => {
      const isFooter =
        section.pageAnchor === 'bottom' || (section.repeatOnEveryPage && section.repeatRole === 'footer');
      if (isFooter || isCompanyLetterheadSection(section)) return;
      const printY = print.pageMargins.top + print.canvasRects![idx].yMm;
      const previewY = preview.pageMargins.top + preview.canvasRects![idx].yMm;
      expect(previewY).toBeCloseTo(printY, 5);
      compared += 1;
    });
    expect(compared).toBeGreaterThan(0);
  });
});

describe('default print format', () => {
  const make = (id: string, itemType: DocumentTemplate['itemType'], isDefault: boolean): DocumentTemplate => ({
    ...DEFAULT_DELIVERY_NOTE,
    id,
    itemType,
    isDefault,
  });
  const templates = [
    make('dn1', 'delivery-note', true),
    make('dn2', 'delivery-note', false),
    make('dispatch', 'dispatch-note', false),
    make('schedule', 'work-schedule', true),
  ];
  const defaults = (list: DocumentTemplate[]) => list.filter((t) => t.isDefault).map((t) => t.id);

  it('keeps the default of other document types', () => {
    expect(defaults(setDefaultDocumentTemplate(templates, 2, true))).toEqual(['dn1', 'dispatch', 'schedule']);
  });

  it('replaces the default within the same type', () => {
    expect(defaults(setDefaultDocumentTemplate(templates, 1, true))).toEqual(['dn2', 'schedule']);
  });

  it('can take the mark off', () => {
    expect(defaults(setDefaultDocumentTemplate(templates, 0, false))).toEqual(['schedule']);
  });
});
