import { DEFAULT_PAD_URL, padImageUrl } from '@/lib/sales/quotationDocument';
import {
  checkLetterheadSize,
  companyLetterheadSrc,
  readCompanyLetterhead,
  writeCompanyLetterhead,
} from '@/lib/utils/companyLetterhead';

const letterhead = {
  driveFileId: 'drive-file-1',
  fileName: 'pad.png',
  mimeType: 'image/png',
  uploadedAt: '2026-12-22T00:00:00.000Z',
};

describe('company letterhead', () => {
  it('saves and removes the letterhead without touching other settings', () => {
    const saved = writeCompanyLetterhead({ currencyCode: 'AED' }, letterhead);
    expect(saved).toEqual({ currencyCode: 'AED', letterhead });
    expect(readCompanyLetterhead(saved)).toEqual(letterhead);
    expect(writeCompanyLetterhead(saved, null)).toEqual({ currencyCode: 'AED' });
  });

  it('ignores missing or unsupported files', () => {
    expect(readCompanyLetterhead(null)).toBeNull();
    expect(readCompanyLetterhead({ letterhead: { ...letterhead, driveFileId: '' } })).toBeNull();
    expect(readCompanyLetterhead({ letterhead: { ...letterhead, mimeType: 'text/html' } })).toBeNull();
  });

  it('shows the uploaded pad on the sheet and the default pad when there is none', () => {
    const src = companyLetterheadSrc('company-1', { letterhead });
    expect(src).toBe('/api/companies/company-1/letterhead?v=drive-file-1');
    expect(padImageUrl(src)).toBe(src);
    expect(padImageUrl(companyLetterheadSrc('company-1', {}))).toBe(DEFAULT_PAD_URL);
    expect(padImageUrl('https://lh3.googleusercontent.com/u/0/d/abc')).toBe(DEFAULT_PAD_URL);
  });

  it('accepts only A4 portrait pages', () => {
    expect(checkLetterheadSize(2480, 3508)).toEqual({});
    expect(checkLetterheadSize(1130, 1600).error).toBeUndefined();
    expect(checkLetterheadSize(1130, 1600).warning).toBeTruthy();
    expect(checkLetterheadSize(3508, 2480).error).toBeTruthy();
    expect(checkLetterheadSize(2550, 3300).error).toBeTruthy();
  });
});
