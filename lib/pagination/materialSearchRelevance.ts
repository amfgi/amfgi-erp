/**
 * Ranks material names for typeahead search. Earlier word matches and prefix
 * matches rank above substring matches later in the name.
 */
export function materialSearchRelevanceScore(name: string, search: string): number {
  const normalizedName = name.toLowerCase().trim();
  const normalizedSearch = search.toLowerCase().trim();
  if (!normalizedSearch) return 0;

  if (normalizedName === normalizedSearch) return 1000;
  if (normalizedName.startsWith(normalizedSearch)) return 900;

  const words = normalizedName.split(/\s+/);
  const wordIndex = words.findIndex((word) => word.startsWith(normalizedSearch));
  if (wordIndex >= 0) {
    return 800 - wordIndex * 10;
  }

  const index = normalizedName.indexOf(normalizedSearch);
  if (index >= 0) {
    return 700 - index;
  }

  return 0;
}

export function sortMaterialsBySearchRelevance<T extends { name: string }>(
  items: T[],
  search: string
): T[] {
  const normalizedSearch = search.trim();
  if (!normalizedSearch) return items;

  return [...items].sort((a, b) => {
    const scoreA = materialSearchRelevanceScore(a.name, normalizedSearch);
    const scoreB = materialSearchRelevanceScore(b.name, normalizedSearch);
    if (scoreB !== scoreA) return scoreB - scoreA;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
}

/** The separate IDs in a material's IDs field, such as "A-1, A-2". */
export function splitMaterialIds(ids: string | null | undefined): string[] {
  return (ids ?? '').split(/[,;\n]+/).map((id) => id.trim()).filter(Boolean);
}

type ProductSearchFields = {
  name: string;
  ids?: string | null;
  externalItemName?: string | null;
  description?: string | null;
};

/** Sorts by the field that matches: IDs first, then the item name, the external item name and the description. */
export function sortMaterialsByProductPriority<T extends ProductSearchFields>(items: T[], search: string): T[] {
  const ranked = items.map((item) => {
    // IDs can hold several, so each one is matched on its own.
    const ids = splitMaterialIds(item.ids).map((id) => materialSearchRelevanceScore(id, search));
    const scores = [
      // A search across the separators still counts as an IDs match.
      Math.max(0, ...ids, item.ids?.toLowerCase().includes(search.toLowerCase().trim()) ? 1 : 0),
      materialSearchRelevanceScore(item.name, search),
      materialSearchRelevanceScore(item.externalItemName ?? '', search),
      materialSearchRelevanceScore(item.description ?? '', search),
    ];
    const field = scores.findIndex((score) => score > 0);
    return { item, field: field < 0 ? scores.length : field, score: scores[field] ?? 0 };
  });
  ranked.sort((a, b) => a.field - b.field
    || b.score - a.score
    || a.item.name.localeCompare(b.item.name, undefined, { sensitivity: 'base' }));
  return ranked.map((entry) => entry.item);
}
