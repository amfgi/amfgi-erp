import { materialSearchRelevanceScore, splitMaterialIds } from '@/lib/pagination/materialSearchRelevance';

/** The texts a material can be found and shown by. */
export type NamedMaterial = {
  name: string;
  ids?: string | null;
  externalItemName?: string | null;
  description?: string | null;
};

function firstFilled(values: Array<string | null | undefined>): string {
  for (const value of values) {
    const text = (value ?? '').replace(/\s+/g, ' ').trim();
    if (text) return text;
  }
  return '';
}

/** The one ID to show when the IDs field holds several: the best match for the search, else the first. */
function searchedId(ids: string | null | undefined, search: string): string {
  let best = '';
  let bestScore = -1;
  for (const id of splitMaterialIds(ids)) {
    const score = materialSearchRelevanceScore(id, search);
    if (score > bestScore) {
      best = id;
      bestScore = score;
    }
  }
  return best;
}

/** What the Product column shows: one ID, else the item name, else the external item name, else the description. */
export function productLabel(material: NamedMaterial, search = ''): string {
  return firstFilled([searchedId(material.ids, search), material.name, material.externalItemName, material.description]);
}

/** The name a customer sees: the external item name, else the item name, else the description. */
export function visibleMaterialName(material: NamedMaterial): string {
  return firstFilled([material.externalItemName, material.name, material.description]);
}
