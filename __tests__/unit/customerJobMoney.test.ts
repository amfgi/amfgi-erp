import { addsToParent, familyCosts, familyTotalFils, jobTotal, shareInvoice, splitFils, sumJobMoney } from '@/lib/customers/customerJobMoney';

describe('job total', () => {
  it('uses the LPO value, then the job work value', () => {
    expect(jobTotal({ lpoFils: 500, workFils: 900 })).toEqual({ totalFils: 500, source: 'lpo' });
    expect(jobTotal({ lpoFils: 0, workFils: 900 })).toEqual({ totalFils: 900, source: 'work' });
    expect(jobTotal({ lpoFils: -5, workFils: 0 })).toBeNull();
  });
});

describe('invoice shared by several jobs', () => {
  it('never loses or adds a fils', () => {
    expect(splitFils(100, [1, 1, 1])).toEqual([33, 34, 33]);
    for (const amount of [0, 1, 1000001, 999999999]) {
      expect(splitFils(amount, [7, 11, 3, 5]).reduce((sum, part) => sum + part, 0)).toBe(amount);
    }
  });

  it('splits by the job totals', () => {
    const shares = shareInvoice(
      { totalFils: 3150000, netFils: 3000000, paidFils: 1000001, openFils: 2149999 },
      [{ id: 'a', totalFils: 10000000 }, { id: 'b', totalFils: 5000000 }],
    );
    expect(shares.map((share) => share.totalFils)).toEqual([2100000, 1050000]);
    expect(shares.reduce((sum, share) => sum + share.paidFils, 0)).toBe(1000001);
    expect(shares.reduce((sum, share) => sum + share.openFils, 0)).toBe(2149999);
  });

  it('splits equally when a job has no total', () => {
    const shares = shareInvoice(
      { totalFils: 100, netFils: 100, paidFils: 0, openFils: 100 },
      [{ id: 'a', totalFils: 10000000 }, { id: 'b', totalFils: null }],
    );
    expect(shares.map((share) => share.totalFils)).toEqual([50, 50]);
  });

  it('gives a single job the whole invoice', () => {
    const invoice = { totalFils: 105, netFils: 100, paidFils: 5, openFils: 100 };
    expect(shareInvoice(invoice, [{ id: 'a', totalFils: null }])).toEqual([{ jobId: 'a', ...invoice }]);
  });
});

describe('job figures', () => {
  const share = (totalFils: number, netFils: number, paidFils: number) => ({ jobId: 'a', totalFils, netFils, paidFils, openFils: totalFils - paidFils });

  it('received, due and not invoiced add up to the job total', () => {
    const money = sumJobMoney(100000, [share(21000, 20000, 21000), share(10500, 10000, 500)]);
    expect(money).toEqual({ invoicedFils: 31500, receivedFils: 21500, dueFils: 10000, toInvoiceFils: 68500, overInvoicedFils: 0 });
  });

  it('does not call VAT over-invoicing', () => {
    expect(sumJobMoney(100000, [share(105000, 100000, 0)])).toMatchObject({ toInvoiceFils: 0, overInvoicedFils: 0 });
    expect(sumJobMoney(100000, [share(126000, 120000, 0)])).toMatchObject({ toInvoiceFils: 0, overInvoicedFils: 20000 });
  });

  it('has nothing left to invoice to show without a job total', () => {
    expect(sumJobMoney(null, [])).toMatchObject({ toInvoiceFils: null, dueFils: 0 });
  });
});

describe('parent job with variations', () => {
  const value = (lpoFils: number, lpoNumber: string | null = null, workFils = 0) => ({ lpoFils, workFils, lpoNumber });

  it('adds the LPO value of extra work', () => {
    expect(familyTotalFils(value(48500000, 'LPO-1'), [value(1200000, 'LPO-2'), value(0)])).toBe(49700000);
    expect(familyTotalFils(value(48500000, 'LPO-1'), [value(48500000, 'LPO-2')])).toBe(97000000);
  });

  it('does not add a copy of the parent value, or a job work value', () => {
    expect(addsToParent(value(48500000, ' LPO-1'), value(48500000, 'LPO-1'))).toBe(false);
    expect(addsToParent(value(500, null), value(500, ''))).toBe(false);
    expect(familyTotalFils(value(48500000), [value(0, null, 900)])).toBe(48500000);
  });

  it('has no total when no job has a value', () => {
    expect(familyTotalFils(value(0), [value(0)])).toBeNull();
    expect(familyTotalFils(value(0), [value(700)])).toBe(700);
  });

  it('leaves out items made on the job when their material is in the cost', () => {
    const costs = familyCosts([{ jobId: 'p', issuedFils: 5000, madeFils: 4000 }, { jobId: 'v', issuedFils: 3000, madeFils: 0 }]);
    expect(costs.get('p')).toEqual({ costFils: 1000, madeFils: 4000 });
    expect(costs.get('v')).toEqual({ costFils: 3000, madeFils: 0 });
  });

  it('keeps items made on the job when no other material was issued', () => {
    expect(familyCosts([{ jobId: 'p', issuedFils: 4000, madeFils: 4000 }]).get('p')).toEqual({ costFils: 4000, madeFils: 0 });
  });
});
