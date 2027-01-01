import { readQuotationCompanyInfo } from '@/lib/sales/quotationCompanyInfo';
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
  it('is empty until the company saves its own', () => {
    expect(readQuotationCompanyInfo({ currencyCode: 'AED' })).toBeNull();
    const document = documentFromRecord({ company: { quotationInfo: null } });
    expect(document.trn).toBe('');
    expect(signatures(document).name).toBe('');
    expect(signatures(document).left).toEqual(info.right);
    expect(signatures(document).right).toEqual(info.right);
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
    const saved = documentFromRecord({ company: { quotationInfo: info } });
    const other = { ...info, trn: '300000000000003', companyName: 'Renamed' };
    const reopened = documentFromRecord({ quotationDocument: saved, company: { quotationInfo: other } });
    expect(reopened.trn).toBe(info.trn);
    expect(signatures(reopened).name).toBe('K&amp;M Industries');
  });
});
