import { DEFAULT_QUOTATION_COMPANY_INFO, readQuotationCompanyInfo } from '@/lib/sales/quotationCompanyInfo';
import { documentFromRecord } from '@/lib/sales/quotationDocument';

const info = {
  trn: '200000000000003',
  companyName: 'K&M Industries',
  left: { name: 'Left <One>', phone: '050', title: 'Sales', email: 'left@example.com' },
  right: { name: '', phone: '', title: '', email: '' },
};

function signatures(document: ReturnType<typeof documentFromRecord>) {
  const block = document.blocks.find((entry) => entry.type === 'signatures');
  if (block?.type !== 'signatures') throw new Error('No signatures');
  return block;
}

describe('quotation company details', () => {
  it('uses the default details until the company saves its own', () => {
    expect(readQuotationCompanyInfo({ currencyCode: 'AED' })).toBeNull();
    const document = documentFromRecord({ company: { quotationInfo: null } });
    expect(document.trn).toBe(DEFAULT_QUOTATION_COMPANY_INFO.trn);
    expect(signatures(document).left).toEqual(DEFAULT_QUOTATION_COMPANY_INFO.left);
  });

  it('starts a new quotation with the saved details, keeps empty fields empty, and escapes markup', () => {
    const document = documentFromRecord({
      company: { quotationInfo: readQuotationCompanyInfo({ quotationInfo: info }) },
    });
    expect(document.trn).toBe(info.trn);
    expect(signatures(document).name).toBe('K&amp;M Industries');
    expect(signatures(document).left.name).toBe('Left &lt;One&gt;');
    expect(signatures(document).right).toEqual(info.right);
  });

  it('leaves a saved quotation unchanged', () => {
    const saved = documentFromRecord({});
    const reopened = documentFromRecord({ quotationDocument: saved, company: { quotationInfo: info } });
    expect(reopened.trn).toBe(DEFAULT_QUOTATION_COMPANY_INFO.trn);
    expect(signatures(reopened).name).toBe(DEFAULT_QUOTATION_COMPANY_INFO.companyName);
  });
});
