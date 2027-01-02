import {
  DEFAULT_EMPLOYEE_EXPORT_COLUMN_KEYS,
  EMPLOYEE_EXPORT_COLUMNS,
  pickExportRowColumns,
  sortEmployeeExportRecords,
} from '@/lib/import-export/employeeExportConfig';
import type { HrEmployeeExportRecord } from '@/store/api/endpoints/hr';

describe('employee export config', () => {
  const sample = (overrides: Partial<HrEmployeeExportRecord> = {}): HrEmployeeExportRecord => ({
    id: 'e1',
    employeeCode: 'B-002',
    fullName: 'Bravo',
    preferredName: null,
    email: null,
    phone: null,
    nationality: null,
    dateOfBirth: null,
    gender: null,
    designation: null,
    department: 'Ops',
    employmentType: null,
    signatureGroup: null,
    hireDate: '2024-06-01',
    terminationDate: null,
    status: 'ACTIVE',
    emergencyContactName: null,
    emergencyContactPhone: null,
    bloodGroup: null,
    portalEnabled: false,
    adminNotes: null,
    profileExtension: { workforce: { employeeType: 'DRIVER', visaHolding: 'NO_VISA', expertises: [] } },
    ...overrides,
  });

  it('picks only selected export columns', () => {
    const row = { ID: 'e1', 'Full Name': 'Jane', Email: 'j@x.com' };
    expect(pickExportRowColumns(row, ['Full Name', 'Email'])).toEqual({
      'Full Name': 'Jane',
      Email: 'j@x.com',
    });
  });

  it('sorts export records by employee code', () => {
    const rows = [sample({ employeeCode: 'B-002' }), sample({ id: 'e2', employeeCode: 'A-001', fullName: 'Alpha' })];
    const sorted = sortEmployeeExportRecords(rows, 'employeeCode', 'asc');
    expect(sorted.map((r) => r.employeeCode)).toEqual(['A-001', 'B-002']);
  });

  it('sorts mixed prefixes by the shared serial, not the prefix text', () => {
    const rows = [
      sample({ id: 'a2', employeeCode: 'AMF-0002', fullName: 'Two' }),
      sample({ id: 't1', employeeCode: 'TMP-0001', fullName: 'Temp' }),
      sample({ id: 'a10', employeeCode: 'AMF-0010', fullName: 'Ten' }),
    ];
    const sorted = sortEmployeeExportRecords(rows, 'employeeCode', 'asc');
    expect(sorted.map((r) => r.employeeCode)).toEqual(['TMP-0001', 'AMF-0002', 'AMF-0010']);
  });

  it('groups companies in name order before the selected sort', () => {
    const company = (id: string, name: string) => ({ id, name, slug: id });
    const rows = [
      sample({
        id: 'b1',
        employeeCode: 'B-0001',
        fullName: 'Bee',
        company: company('b', 'Beta'),
      }),
      sample({
        id: 'a10',
        employeeCode: 'A-0010',
        fullName: 'Ten',
        company: company('a', 'Alpha'),
      }),
      sample({
        id: 'a1',
        employeeCode: 'A-0001',
        fullName: 'One',
        company: company('a', 'Alpha'),
      }),
      sample({ id: 'none', employeeCode: 'Z-0001', fullName: 'None', company: null }),
    ];
    const sorted = sortEmployeeExportRecords(rows, 'employeeCode', 'asc');
    expect(sorted.map((row) => row.employeeCode)).toEqual(['A-0001', 'A-0010', 'B-0001', 'Z-0001']);
  });

  it('keeps company blocks in name order when the inner sort is descending', () => {
    const company = (id: string, name: string) => ({ id, name, slug: id });
    const rows = [
      sample({ id: 'b', fullName: 'Ann', company: company('b', 'Beta') }),
      sample({ id: 'a', fullName: 'Zoe', company: company('a', 'Alpha') }),
    ];
    const sorted = sortEmployeeExportRecords(rows, 'fullName', 'desc');
    expect(sorted.map((row) => row.fullName)).toEqual(['Zoe', 'Ann']);
  });

  it('keeps temporary employees after the regular employees of the same company', () => {
    const company = (id: string, name: string) => ({ id, name, slug: id });
    const rows = [
      sample({
        id: 'at',
        employeeCode: 'TEMP-0001',
        fullName: 'Alpha temp',
        employmentType: 'Temporary',
        company: company('a', 'Alpha'),
      }),
      sample({
        id: 'a1',
        employeeCode: 'A-0001',
        fullName: 'Alpha regular',
        employmentType: 'Permanent',
        company: company('a', 'Alpha'),
      }),
      sample({
        id: 'bt',
        employeeCode: 'B-0001',
        fullName: 'Beta temp',
        employmentType: 'Temporary',
        company: company('b', 'Beta'),
      }),
      sample({
        id: 'b2',
        employeeCode: 'B-0010',
        fullName: 'Beta regular',
        employmentType: 'Permanent',
        company: company('b', 'Beta'),
      }),
    ];
    const sorted = sortEmployeeExportRecords(rows, 'fullName', 'desc');
    expect(sorted.map((row) => row.employeeCode)).toEqual(['A-0001', 'TEMP-0001', 'B-0010', 'B-0001']);
  });

  it('defines a default column list covering all export fields', () => {
    expect(DEFAULT_EMPLOYEE_EXPORT_COLUMN_KEYS.length).toBe(EMPLOYEE_EXPORT_COLUMNS.length);
  });
});
