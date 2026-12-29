// Minimal structural types for the public Zotero 11 APIs used in Phase 1.
// Checked against the installed 11.0 application (build 20261221135807).
export interface BibliographicItem {
  readonly id: number;
  readonly libraryID: number;
  readonly key: string;
  readonly parentItemID?: number | false;
  isAttachment?(): boolean;
  readonly deleted?: boolean;
  readonly isFeedItem?: boolean;
  isRegularItem(): boolean;
  getDisplayTitle(): string;
}

export interface ItemMenuContext {
  readonly items?: readonly BibliographicItem[];
  readonly menuElem: Element;
  setEnabled(enabled: boolean): void;
  setVisible(visible: boolean): void;
}

export interface ItemMenuOptions {
  pluginID: string;
  menuID: string;
  target: "main/library/item";
  menus: {
    menuType: "menuitem";
    onShowing(event: Event, context: ItemMenuContext): void;
    onCommand(event: Event, context: ItemMenuContext): void | Promise<void>;
  }[];
}

export interface PreferencePaneOptions {
  pluginID: string;
  id: string;
  src: string;
  label: string;
  scripts?: string[];
}

export interface ZoteroHost {
  HistoryAutoTaggerStatistics?: import("../zotero/statistics-window.ts").StatisticsCommands;
  HistoryAutoTaggerVocabularies?: import("../vocabulary/catalog.ts").VocabularyService;
  MenuManager: {
    registerMenu(options: ItemMenuOptions): string | false;
    unregisterMenu(id: string): boolean;
  };
  PreferencePanes: {
    register(options: PreferencePaneOptions): Promise<string>;
    unregister(id: string): void;
  };
  debug(message: string): void;
  logError(error: Error): void;
}

export interface PromptService {
  alert(parent: Window | null, title: string, text: string): void;
  prompt?(
    parent: Window | null,
    title: string,
    text: string,
    value: { value: string },
    checkMessage: null,
    checkState: { value: boolean },
  ): boolean;
  confirm?(parent: Window | null, title: string, text: string): boolean;
  select?(
    parent: Window | null,
    title: string,
    text: string,
    list: string[],
    selected: { value: number },
  ): boolean;
}

export interface BootstrapData {
  id: string;
  version: string;
  rootURI: string;
}
