import {
  companyIdWhere,
  isCompanyAccessible,
  resolveHrCompanyScope,
  resolveHrWriteCompanyId,
} from '@/lib/hr/hrCompanyScope';

describe('hrCompanyScope helpers', () => {
  it('companyIdWhere uses equality for a single id', () => {
    expect(companyIdWhere(['c1'])).toEqual({ companyId: 'c1' });
  });

  it('companyIdWhere uses in for multiple ids', () => {
    expect(companyIdWhere(['c1', 'c2'])).toEqual({ companyId: { in: ['c1', 'c2'] } });
  });

  it('isCompanyAccessible checks membership', () => {
    expect(isCompanyAccessible('c1', ['c1', 'c2'])).toBe(true);
    expect(isCompanyAccessible('c3', ['c1', 'c2'])).toBe(false);
  });

  it('resolveHrWriteCompanyId prefers requested over active', () => {
    expect(
      resolveHrWriteCompanyId({ requestedCompanyId: 'req', activeCompanyId: 'active' })
    ).toBe('req');
    expect(resolveHrWriteCompanyId({ requestedCompanyId: null, activeCompanyId: 'active' })).toBe(
      'active'
    );
    expect(resolveHrWriteCompanyId({ requestedCompanyId: '  ', activeCompanyId: null })).toBe(null);
  });
});

describe('resolveHrCompanyScope', () => {
  const accessibleCompanyIds = ['c1', 'c2'];

  it('uses only the sidebar company, also when none is sent', () => {
    expect(resolveHrCompanyScope({ accessibleCompanyIds, activeCompanyId: 'c1' })).toEqual({
      ok: true,
      companyIds: ['c1'],
      companyId: 'c1',
    });
    expect(
      resolveHrCompanyScope({ accessibleCompanyIds, activeCompanyId: 'c1', requireCompanyId: true })
    ).toMatchObject({ ok: true, companyId: 'c1' });
  });

  it('refuses another company than the sidebar one', () => {
    expect(
      resolveHrCompanyScope({ accessibleCompanyIds, activeCompanyId: 'c1', requestedCompanyId: 'c2' })
    ).toEqual({ ok: false, reason: 'company_mismatch' });
  });

  it('refuses a sidebar company where the permission is missing', () => {
    expect(resolveHrCompanyScope({ accessibleCompanyIds: ['c2'], activeCompanyId: 'c1' })).toEqual({
      ok: false,
      reason: 'forbidden',
    });
  });

  it('spans accessible companies only without a sidebar company', () => {
    expect(resolveHrCompanyScope({ accessibleCompanyIds, activeCompanyId: null })).toEqual({
      ok: true,
      companyIds: ['c1', 'c2'],
      companyId: null,
    });
    expect(
      resolveHrCompanyScope({ accessibleCompanyIds, activeCompanyId: null, requestedCompanyId: 'c2' })
    ).toMatchObject({ ok: true, companyIds: ['c2'] });
    expect(
      resolveHrCompanyScope({ accessibleCompanyIds, activeCompanyId: null, requireCompanyId: true })
    ).toEqual({ ok: false, reason: 'company_required' });
  });
});
