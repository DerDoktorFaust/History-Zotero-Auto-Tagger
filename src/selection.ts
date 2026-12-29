import type { BibliographicItem } from "./zotero/api.ts";

export function isPublication(item: BibliographicItem): boolean {
  return item.isRegularItem() && !item.deleted && !item.isFeedItem;
}

export function canClassify(items: readonly BibliographicItem[]): boolean {
  return items.length > 0 && items.every(isPublication);
}

export function selectionDiagnostic(
  items: readonly BibliographicItem[],
): string {
  if (!canClassify(items)) {
    return "Select one or more bibliographic publications. Attachments, notes, annotations, feed entries and deleted items are ineligible.";
  }

  const lines = items.map((item, index) => {
    const title = item.getDisplayTitle().trim() || "(Untitled publication)";
    return `${index + 1}. ${title}\n   Library ${item.libraryID} · Item ${item.key}`;
  });
  const noun = items.length === 1 ? "publication" : "publications";
  return [
    `Phase 1 diagnostic — ${items.length} selected ${noun}`,
    ...lines,
    "Diagnostic only. No PDF extraction, AI request or tag changes were performed.",
  ].join("\n\n");
}

export function resolveSelection(
  items: readonly BibliographicItem[],
  getParent?: (id: number) => BibliographicItem | undefined,
) {
  const publications: BibliographicItem[] = [],
    rejected: string[] = [];
  const seen = new Set<string>();
  for (const selected of items) {
    let item = selected;
    try {
      if (selected.isAttachment?.() && selected.parentItemID && getParent)
        item = getParent(selected.parentItemID) ?? selected;
      if (!isPublication(item)) {
        rejected.push("Unsupported or inaccessible item: " + selected.key);
        continue;
      }
      const key = item.libraryID + ":" + item.key;
      if (!seen.has(key)) {
        seen.add(key);
        publications.push(item);
      }
    } catch {
      rejected.push("Inaccessible selected item.");
    }
  }
  return { publications, rejected };
}
