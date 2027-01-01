export type QuotationSigner = { name: string; phone: string; title: string; email: string };

/** Company details that a new quotation starts with. */
export type QuotationCompanyInfo = {
  trn: string;
  companyName: string;
  left: QuotationSigner;
  right: QuotationSigner;
};

/** Used until a company saves its own details. Stays empty, so no company shows another company's. */
export const EMPTY_QUOTATION_COMPANY_INFO: QuotationCompanyInfo = {
  trn: '',
  companyName: '',
  left: { name: '', phone: '', title: '', email: '' },
  right: { name: '', phone: '', title: '', email: '' },
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function signer(value: unknown): QuotationSigner {
  const record = asRecord(value);
  return { name: text(record.name), phone: text(record.phone), title: text(record.title), email: text(record.email) };
}

/**
 * Reads `Company.operationalSettings.quotationInfo`. Null when the company never saved it.
 * Once saved, a field left empty stays empty, so one company never shows another company's signer.
 */
export function readQuotationCompanyInfo(operationalSettings: unknown): QuotationCompanyInfo | null {
  const saved = asRecord(operationalSettings).quotationInfo;
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null;
  const record = asRecord(saved);
  return {
    trn: text(record.trn),
    companyName: text(record.companyName),
    left: signer(record.left),
    right: signer(record.right),
  };
}
