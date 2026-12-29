import type { BibliographicItem } from "./api.ts";

/** Only reads the selected item's tags. No save/mutation API is exposed. */
export async function existingItemTags(
  item: BibliographicItem,
): Promise<string[]> {
  const source = item as BibliographicItem & {
    loadDataType?(type: "tags"): Promise<void>;
    getTags?(): { tag: string; type?: number }[];
  };
  if (!source.getTags)
    throw new Error(
      "Existing Zotero tags could not be read. Classification review was not opened.",
    );
  await source.loadDataType?.("tags");
  return [...new Set(source.getTags().map((tag) => tag.tag))];
}
