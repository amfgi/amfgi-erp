/**
 * Reads a custom section's text into lines and label and value pairs. Nothing here touches the database, so the
 * sheet in the browser reads a section the same way the server stores it (see sectionData.ts).
 */

export type SectionField = { label: string; value: string };

const LABELLED = /^(\s*([^:：=\t]{1,60}?)\s*(?::|：|=|\t|\s[-–—](?=\s|$))\s*)(.*)$/;

/** A line's label and where its value starts. The value can still be empty, as in "Building:". Null when it has no label. */
export function lineLabel(line: string): { label: string; valueStart: number; value: string } | null {
  const match = line.match(LABELLED);
  return match && match[2].trim() ? { label: match[2].trim(), valueStart: match[1].length, value: match[3].trim() } : null;
}

const ENTITIES: Record<string, string> = { nbsp: ' ', '#160': ' ', lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' };

function decode(value: string) {
  return value.replace(/&(nbsp|#160|lt|gt|quot|#39|amp);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole);
}

/** Where a line ends: a line break, or the start or end of a block. */
const BREAKS = /<\s*br\s*\/?>|<\/?\s*(?:p|div|li|ul|ol|tr|table|h[1-6]|blockquote)\b[^>]*>|\n/gi;

/** A table cell with one line in it is read as plain text, so its row stays one line. */
function flatCell(cell: string) {
  const inner = cell.replace(/^<[^>]*>|<\/\s*t[dh]\s*>$/gi, '');
  const lines = inner.split(BREAKS).filter((part) => decode(part.replace(/<[^>]*>/g, '')).trim());
  return lines.length <= 1 ? `<td>${inner.replace(BREAKS, '')}</td>` : cell;
}

/**
 * Rich text to plain lines: a line per paragraph or line break, table cells split by a tab. A block starts a new
 * line too: after Enter the browser keeps the first line bare and puts only the next ones in a div.
 */
export function richTextLines(html: string | null | undefined): string[] {
  const text = decode(String(html ?? '')
    .replace(/<t[dh]\b[^>]*>(?:(?!<t[dh]\b)[\s\S])*?<\/\s*t[dh]\s*>/gi, flatCell)
    .replace(BREAKS, '\n')
    .replace(/<\/\s*t[dh]\s*>/gi, '\t')
    .replace(/<[^>]*>/g, ''));
  return text
    .split('\n')
    .map((line) => line.replace(/\t+$/g, '').replace(/[ \u00a0]+/g, ' ').trim())
    .filter(Boolean);
}

/** The key a label is kept under: lowercase words, so "Building No." and "building no" match. */
export function labelKey(label: string) {
  return label.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 60);
}

/**
 * Reads label and value pairs from a section. "Label: value", "Label = value", "Label - value" and two-cell
 * table rows are pairs. A section whose lines have no labels is one pair: its title and its text, so a section
 * titled "Building" with "Tower A" under it gives building = Tower A. Pairs can be typed in the title as well.
 */
export function sectionFields(title: string, body: string): SectionField[] {
  const fields: SectionField[] = [];
  const heading = richTextLines(title).filter((line) => {
    const match = lineLabel(line);
    if (match?.value) fields.push({ label: match.label, value: match.value.replace(/\t/g, ' ') });
    return !match?.value;
  }).join(' ');
  const lines = richTextLines(body);
  const loose: string[] = [];
  for (const line of lines) {
    const match = lineLabel(line);
    // A label with nothing after it has no data yet.
    if (match) {
      if (match.value) fields.push({ label: match.label, value: match.value.replace(/\t/g, ' ') });
    } else loose.push(line.replace(/\t/g, ' '));
  }
  if (heading && loose.length) fields.unshift({ label: heading, value: loose.join('\n') });
  else if (!heading && loose.length && !fields.length) fields.push({ label: '', value: loose.join('\n') });
  return fields.map((field) => ({ label: field.label.slice(0, 200), value: field.value.slice(0, 5000) }));
}

/** The pairs keyed by label for JSON queries. A label used twice keeps every value, joined by a new line. */
export function fieldValues(fields: SectionField[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of fields) {
    const key = labelKey(field.label);
    if (!key) continue;
    values[key] = values[key] ? `${values[key]}\n${field.value}` : field.value;
  }
  return values;
}
