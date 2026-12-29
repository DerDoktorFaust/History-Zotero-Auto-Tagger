import type { BibliographicItem } from "./api.ts";
import { publicationIdentity } from "./pdf-source.ts";
import type { PublicationMetadata } from "../classification/evidence.ts";

interface MetadataItem extends BibliographicItem {
  itemTypeID?: number;
  loadDataType?(type: "itemData" | "creators"): Promise<void>;
  getField?(
    field: string,
    unformatted?: boolean,
    includeBaseMapped?: boolean,
  ): unknown;
  getCreatorsJSON?(): {
    firstName?: string;
    lastName?: string;
    name?: string;
    creatorType?: string;
  }[];
}
export interface MetadataHost {
  ItemTypes: { getName(id: number): string };
}

export async function publicationMetadata(
  item: MetadataItem,
  host: MetadataHost,
): Promise<PublicationMetadata> {
  const loaded = new Set<string>();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return readLoadedMetadata(item, host);
    } catch (error) {
      // Load only the missing bibliographic data, never notes, tags or annotations.
      const message =
        typeof error === "object" && error !== null && "message" in error
          ? String(error.message)
          : "";
      const type = /['"]creators['"] not loaded/i.test(message)
        ? "creators"
        : /['"]itemData['"] not loaded|Item data not loaded/i.test(message)
          ? "itemData"
          : undefined;
      if (!type || !item.loadDataType || loaded.has(type)) throw error;
      loaded.add(type);
      await item.loadDataType(type);
    }
  }
  throw new Error("Bibliographic metadata could not be loaded.");
}

export function readLoadedMetadata(
  item: MetadataItem,
  host: MetadataHost,
): PublicationMetadata {
  if (
    typeof item.getField !== "function" ||
    typeof item.getCreatorsJSON !== "function" ||
    !item.itemTypeID
  )
    throw new Error("Zotero metadata API unavailable.");
  const field = (name: string) => {
    const value = item.getField!(name, false, true);
    return typeof value === "string" ? value.trim() : "";
  };
  const publication = publicationIdentity(item);
  return {
    publication,
    title: field("title") || publication.title,
    abstract: field("abstractNote"),
    itemType: host.ItemTypes.getName(item.itemTypeID),
    creators: item
      .getCreatorsJSON()
      .filter((c) =>
        [
          "author",
          "editor",
          "bookAuthor",
          "contributor",
          "translator",
        ].includes(c.creatorType ?? ""),
      )
      .map(
        (c) =>
          `${c.creatorType}: ${c.name ?? [c.firstName, c.lastName].filter(Boolean).join(" ")}`,
      ),
    publicationDate: field("date"),
    publicationPlace: field("place"),
    publisher: field("publisher"),
    container: field("publicationTitle") || field("bookTitle"),
    language: field("language"),
  };
}
