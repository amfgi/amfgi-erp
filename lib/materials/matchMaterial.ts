import { splitMaterialIds } from '@/lib/pagination/materialSearchRelevance';

import { isNonStock } from './nonStock';
import { productLabel, type NamedMaterial } from './materialNames';

export type MatchableMaterial = NamedMaterial & { id: string; unit: string; stockType?: string };

/** A material found for a text, as the Product column shows and links it. */
export type MatchedMaterial = { id: string; product: string; unit: string; nonStock?: true };

function clean(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** An ID long enough, and with a number in it, to be told apart from an ordinary word such as "GRP" or a size. */
function standsOut(id: string): boolean {
  return id.length >= 4 && /\d/.test(id) && /[a-z]/i.test(id);
}

function namesId(text: string, id: string): boolean {
  const at = text.indexOf(id);
  if (at < 0) return false;
  const joined = /[\p{L}\p{N}_-]/u;
  return !joined.test(text[at - 1] ?? ' ') && !joined.test(text[at + id.length] ?? ' ');
}

/**
 * The one material a quoted item stands for: the same text as one of its IDs, its name, its external name or its
 * description, in that order, or an ID written inside the text. Null when none matches, or when more than one does.
 */
export function matchMaterial(text: string, materials: MatchableMaterial[]): MatchedMaterial | null {
  const wanted = clean(text);
  if (!wanted) return null;
  const idIn = (material: MatchableMaterial, same: (id: string) => boolean) => splitMaterialIds(material.ids).find((id) => same(clean(id)));
  const sameId = (material: MatchableMaterial) => idIn(material, (id) => id === wanted);
  const idInside = (material: MatchableMaterial) => idIn(material, (id) => standsOut(id) && namesId(wanted, id));
  const ways: Array<(material: MatchableMaterial) => boolean> = [
    (material) => Boolean(sameId(material)),
    (material) => clean(material.name) === wanted,
    (material) => clean(material.externalItemName) === wanted,
    (material) => clean(material.description) === wanted,
    (material) => Boolean(idInside(material)),
  ];
  for (const matches of ways) {
    const found = materials.filter(matches);
    if (found.length > 1) return null;
    if (found.length === 1) {
      const [material] = found;
      return { id: material.id, product: productLabel(material, sameId(material) ?? idInside(material) ?? ''), unit: material.unit, ...(isNonStock(material.stockType) ? { nonStock: true } : {}) };
    }
  }
  return null;
}
