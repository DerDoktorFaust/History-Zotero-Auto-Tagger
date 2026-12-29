/** Native Zotero 11 temporary advanced-search window, checked against installed
 * libraryView.js _getAdvancedSearchTabData. Never saves a search or reads items. */
export interface VocabularySearchHost {
  HistoryAutoTaggerStatistics?: import("./statistics-window.ts").StatisticsCommands;
  getMainWindow?(): Window & {
    ZoteroPane?: { getSelectedLibraryIDs(): number[] };
  };
  Search?: new () => {
    libraryID: number;
    addCondition(field: string, operator: string, value: string): unknown;
    toJSON(): unknown;
  };
  openMainWindow?(options: {
    libraryTabState: {
      collections: string[];
      advancedSearch: {
        state: "open";
        type: "temporary";
        active: true;
        search: unknown;
        libraryID: number;
      };
    };
  }): unknown;
  Utilities?: { Internal?: { copyTextToClipboard?(text: string): void } };
}
export function findVocabularyTag(host: VocabularySearchHost, label: string) {
  const ids = host.getMainWindow?.()?.ZoteroPane?.getSelectedLibraryIDs();
  if (!ids || ids.length !== 1 || !Number.isSafeInteger(ids[0]) || ids[0]! <= 0)
    throw new Error(
      "Select exactly one library in Zotero before finding publications.",
    );
  if (!host.Search || !host.openMainWindow)
    throw new Error(
      "Native temporary tag search is unavailable in this Zotero session. Copy the label and use Advanced Search: Tag is [label].",
    );
  const libraryID = ids[0]!;
  const search = new host.Search();
  search.libraryID = libraryID;
  search.addCondition("tag", "is", label);
  // Only tags on publications, not tags inherited from attachments or notes.
  search.addCondition("noChildren", "true", "");
  for (const type of ["attachment", "note", "annotation"])
    search.addCondition("itemType", "isNot", type);
  return host.openMainWindow({
    libraryTabState: {
      collections: [`L${libraryID}`],
      advancedSearch: {
        state: "open",
        type: "temporary",
        active: true,
        search: search.toJSON(),
        libraryID,
      },
    },
  });
}
