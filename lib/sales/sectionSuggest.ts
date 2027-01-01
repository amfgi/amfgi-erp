import type { StoredSectionData } from './sectionData';
import { labelKey, type SectionField } from './sectionFields';

/** What the suggestions need of a stored section. */
export type SectionSource = Pick<StoredSectionData, 'invoiceId' | 'number' | 'date' | 'title' | 'fields'>;

/** label: null for a section typed without labels, whose whole text is the value. */
export type SectionSuggestion = { value: string; source: SectionSource; label: string | null };

const SHOWN = 8;
const sameText = (value: string) => value.replace(/\s+/g, ' ').trim().toLowerCase();

/** The stored value for one label, or a label-free section's whole text. */
export function storedValue(source: SectionSource, label: string | null): string {
  if (label !== null) return source.fields.find((field) => labelKey(field.label) === labelKey(label))?.value ?? '';
  const [only, ...more] = source.fields;
  return only && !more.length && labelKey(only.label) === labelKey(source.title) ? only.value : '';
}

/**
 * The values to offer for what is typed: each once, from the newest document that has it. The document being
 * edited is left out, so its own half-typed text is never offered back.
 */
export function sectionSuggestions(sources: SectionSource[], ask: { label: string | null; query: string; invoiceId?: string }): SectionSuggestion[] {
  const query = sameText(ask.query);
  const seen = new Set<string>();
  const found: SectionSuggestion[] = [];
  for (const source of sources) {
    if (source.invoiceId === ask.invoiceId) continue;
    const value = storedValue(source, ask.label);
    const key = sameText(value);
    if (!key || value.trim() === ask.query.trim() || !key.includes(query) || seen.has(key)) continue;
    seen.add(key);
    found.push({ value, source, label: ask.label });
    if (found.length === SHOWN) break;
  }
  return found;
}

/** The document's other values, shown under a suggestion to tell two apart. */
export function otherValues(suggestion: SectionSuggestion): string {
  if (suggestion.label === null) return '';
  const key = labelKey(suggestion.label);
  return suggestion.source.fields
    .filter((field: SectionField) => labelKey(field.label) !== key)
    .map((field) => (field.label ? `${field.label}: ${field.value}` : field.value).replace(/\s+/g, ' '))
    .join(', ');
}
