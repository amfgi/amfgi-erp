import { lineLabel, richTextLines, sectionFields } from '@/lib/sales/sectionFields';
import { otherValues, sectionSuggestions, storedValue, type SectionSource } from '@/lib/sales/sectionSuggest';

const source = (invoiceId: string, title: string, body: string): SectionSource => ({ invoiceId, number: invoiceId, date: '2026-12-01', title, fields: sectionFields(title, body) });

describe('reading lines as the browser writes them', () => {
  it('splits a bare first line from the divs after it', () => {
    expect(richTextLines('Building: Tower A<div>Plot No: 12</div><div>Area: <br></div>')).toEqual(['Building: Tower A', 'Plot No: 12', 'Area:']);
  });
  it('keeps a table row together when its cells hold a box', () => {
    expect(richTextLines('<table><tbody><tr><td><div class="quotation-cell-box">Plot</div></td><td><div class="quotation-cell-box">812<br></div></td></tr></tbody></table>')).toEqual(['Plot\t812']);
  });
  it('does not store a label without a value', () => {
    expect(sectionFields('Site', 'Building:<div>Plot No: 12</div>')).toEqual([{ label: 'Plot No', value: '12' }]);
  });
  it('reads labels typed in the title', () => {
    const title = 'Bus No                  &nbsp;&nbsp;<span style="font-weight: normal;">: Hino 1J</span><div><span></span></div><div>Driver Name          <span>: Rahim</span></div>';
    expect(sectionFields(title, '')).toEqual([{ label: 'Bus No', value: 'Hino 1J' }, { label: 'Driver Name', value: 'Rahim' }]);
    expect(sectionFields('Building:', 'Tower A')).toEqual([{ label: 'Building:', value: 'Tower A' }]);
  });
  it('finds an empty value', () => {
    expect(lineLabel('Building: ')).toEqual({ label: 'Building', valueStart: 10, value: '' });
    expect(lineLabel('Tower A')).toBeNull();
  });
});

describe('sectionSuggestions', () => {
  const sources = [
    source('3', 'Site', 'Building: Tower B<div>Plot No: 20</div>'),
    source('2', 'Site', 'Building: tower a<div>Plot No: 13</div>'),
    source('1', 'Site', 'Building: Tower A<div>Plot No: 12</div>'),
  ];
  const values = (ask: Parameters<typeof sectionSuggestions>[1]) => sectionSuggestions(sources, ask).map((item) => item.value);

  it('offers only the label being typed, each value once, newest first', () => {
    expect(values({ label: 'building', query: '' })).toEqual(['Tower B', 'tower a']);
    expect(values({ label: 'Plot No', query: '1' })).toEqual(['13', '12']);
  });
  it('leaves out the open document and a value already typed in full', () => {
    expect(values({ label: 'Building', query: '', invoiceId: '3' })).toEqual(['tower a']);
    expect(values({ label: 'Building', query: 'Tower B' })).toEqual([]);
  });
  it('shows at most 8', () => {
    const many = Array.from({ length: 12 }, (_, index) => source(String(index), '', `Flat: ${index}`));
    expect(sectionSuggestions(many, { label: 'Flat', query: '' })).toHaveLength(8);
  });
  it('tells the same document\'s other values', () => {
    const [first] = sectionSuggestions(sources, { label: 'Building', query: '' });
    expect(otherValues(first)).toBe('Plot No: 20');
    expect(storedValue(first.source, 'plot no.')).toBe('20');
  });
  it('offers the whole text of a section without labels', () => {
    const plain = source('9', 'Delivery', 'Gate 4<div>Ask for Ali</div>');
    expect(sectionSuggestions([plain, ...sources], { label: null, query: 'gate' }).map((item) => item.value)).toEqual(['Gate 4\nAsk for Ali']);
  });
});
