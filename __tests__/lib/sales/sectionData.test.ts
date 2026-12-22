import { fieldValues, labelKey, richTextLines, sectionFields } from '@/lib/sales/sectionData';

describe('stored section data', () => {
  it('reads lines from rich text, table cells split by tabs', () => {
    expect(richTextLines('<div>Building: <b>Tower A</b></div><div>Flat\u0026nbsp;12<br>Floor 3</div>')).toEqual(['Building: Tower A', 'Flat 12', 'Floor 3']);
    expect(richTextLines('<table><tr><td>Plot</td><td>812</td></tr></table>')).toEqual(['Plot\t812']);
  });

  it('reads label and value pairs', () => {
    expect(sectionFields('Site', '<div>Building No: 7</div><div>Area = Al Nahda</div><div>Unit - 1204</div><table><tr><td>Plot</td><td>812</td></tr></table>')).toEqual([
      { label: 'Building No', value: '7' },
      { label: 'Area', value: 'Al Nahda' },
      { label: 'Unit', value: '1204' },
      { label: 'Plot', value: '812' },
    ]);
  });

  it('uses the title as the label of plain text', () => {
    expect(sectionFields('<b>Building</b>', 'Tower A, Al Barsha')).toEqual([{ label: 'Building', value: 'Tower A, Al Barsha' }]);
    expect(sectionFields('', 'Just a note')).toEqual([{ label: '', value: 'Just a note' }]);
    expect(sectionFields('Title', '')).toEqual([]);
  });

  it('keys values by a loose label', () => {
    expect(labelKey(' Building No. ')).toBe('building no');
    expect(sectionFields('', 'Al-Nahda Tower: B-2')).toEqual([{ label: 'Al-Nahda Tower', value: 'B-2' }]);
    expect(fieldValues([{ label: 'Building', value: 'A' }, { label: 'building', value: 'B' }, { label: '', value: 'x' }])).toEqual({ building: 'A\nB' });
  });
});
