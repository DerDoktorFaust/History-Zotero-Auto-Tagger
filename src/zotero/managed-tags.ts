import type {
  TagAPI,
  TagLibrary,
  ManagedSnapshot,
  TagTarget,
} from "../application/operations.ts";
import type { Publication } from "../pdf/extraction.ts";
import { historyFingerprint, metadataFingerprint } from "../history/records.ts";
import { tagKey, type NativeTag } from "../application/service.ts";
import { publicationMetadata } from "./metadata.ts";
import type { NativeTagItem } from "./tag-store.ts";

interface ManagedItem extends NativeTagItem {
  dateModified: string;
  isAttachment(): boolean;
  isNote(): boolean;
  isAnnotation(): boolean;
  setTags(tags: NativeTag[]): void;
}
export interface ManagedTagHost {
  Items: {
    getAsync(id: number): Promise<unknown>;
    getByLibraryAndKeyAsync?(libraryID: number, key: string): Promise<unknown>;
    getAll(
      libraryID: number,
      onlyTopLevel: boolean,
      includeDeleted: boolean,
      asIDs: boolean,
    ): Promise<number[]>;
  };
  Libraries: {
    get(id: number):
      | {
          editable: boolean;
          libraryType: string;
          name: string;
          groupID?: number;
        }
      | undefined;
    getAll(): {
      libraryID: number;
      name: string;
      libraryType: string;
      editable: boolean;
      groupID?: number;
    }[];
  };
  ItemTypes: { getName(id: number): string };
  DB: {
    executeTransaction<T>(action: () => Promise<T>): Promise<T>;
    requireTransaction(): void;
  };
  Notifier: {
    registerObserver(
      observer: {
        notify(
          event: string,
          type: string,
          ids: (string | number)[],
          extra?: Record<string, { tag?: string }>,
        ): void;
      },
      types: string[],
      id: string,
    ): string;
    unregisterObserver(id: string): void;
  };
}
/** Supported Item APIs only. Normal notifier and sync behavior stays enabled. */
export class NativeManagedTags implements TagAPI {
  private readonly touched = new Set<ManagedItem>();
  constructor(
    private readonly host: ManagedTagHost,
    private readonly validate?: (target: TagTarget) => Promise<void>,
  ) {}
  async validateTarget(target: TagTarget) {
    await this.validate?.(target);
  }
  observe(changed: (publication: Publication, changedTags: string[]) => void) {
    const observer = this.host.Notifier.registerObserver(
      {
        notify: (event, type, ids, extra) => {
          if (event === "refresh") return;
          const affected = new Map<number, Set<string>>();
          for (const value of ids) {
            const id = Number(String(value).split("-")[0]);
            if (
              !Number.isSafeInteger(id) ||
              [...this.touched].some((item) => item.id === id)
            )
              continue;
            let tags = affected.get(id);
            if (!tags) affected.set(id, (tags = new Set()));
            if (
              type === "item-tag" &&
              typeof extra?.[String(value)]?.tag === "string"
            )
              tags.add(extra[String(value)]!.tag!);
          }
          for (const [id, tags] of affected)
            void this.host.Items.getAsync(id).then((value) => {
              const item = value as ManagedItem | undefined;
              if (item)
                changed(
                  {
                    id: item.id,
                    libraryID: item.libraryID,
                    key: item.key,
                    title: "",
                  },
                  [...tags],
                );
            });
        },
      },
      ["item", "item-tag"],
      "history-auto-tagger-tag-provenance",
    );
    return () => this.host.Notifier.unregisterObserver(observer);
  }

  libraries(): TagLibrary[] {
    return this.host.Libraries.getAll()
      .filter((l) => l.editable && ["user", "group"].includes(l.libraryType))
      .map((l) => ({
        id: l.libraryID,
        name: l.name,
        type: l.libraryType,
        groupID: l.groupID,
      }));
  }
  private async item(p: Publication) {
    const item = (
      this.host.Items.getByLibraryAndKeyAsync
        ? await this.host.Items.getByLibraryAndKeyAsync(p.libraryID, p.key)
        : await this.host.Items.getAsync(p.id)
    ) as ManagedItem | undefined;
    const library = this.host.Libraries.get(p.libraryID);
    if (
      !item ||
      item.key !== p.key ||
      item.libraryID !== p.libraryID ||
      item.deleted ||
      item.isFeedItem ||
      !item.isEditable() ||
      !library?.editable ||
      !["user", "group"].includes(library.libraryType)
    )
      throw new Error(
        "Item is missing, moved, deleted or in a read-only/unsupported library.",
      );
    if (item.hasChanged())
      throw new Error(
        "Item has unsaved edits; finish them before changing tags.",
      );
    return item;
  }
  async snapshot(p: Publication): Promise<ManagedSnapshot> {
    const item = await this.item(p);
    for (const type of item.isRegularItem()
      ? ["itemData", "creators", "tags"]
      : ["itemData", "tags"])
      await item.loadDataType(type);
    if (item.hasChanged())
      throw new Error("Item changed while its tag snapshot was read.");
    const tags = item.getTags().map((t) => ({ tag: t.tag, type: t.type ?? 0 }));
    const source = item.isRegularItem()
      ? metadataFingerprint(await publicationMetadata(item, this.host))
      : historyFingerprint([item.key, item.dateModified]);
    return {
      publication: {
        id: item.id,
        libraryID: item.libraryID,
        key: item.key,
        title: item.getDisplayTitle(),
      },
      tags,
      category: item.isRegularItem()
        ? "publication"
        : item.isAttachment()
          ? "attachment"
          : item.isNote()
            ? "note"
            : item.isAnnotation()
              ? "annotation"
              : "other",
      source,
      stamp: historyFingerprint([source, item.dateModified, tagKey(tags)]),
    };
  }
  async publications(libraryID: number) {
    if (!this.libraries().some((l) => l.id === libraryID))
      throw new Error("Choose an explicitly writable library.");
    const ids = await this.host.Items.getAll(libraryID, false, false, true),
      result: Publication[] = [];
    for (const id of ids) {
      const item = (await this.host.Items.getAsync(id)) as ManagedItem;
      if (item.libraryID !== libraryID || item.deleted) continue;
      await item.loadDataType("itemData");
      result.push({
        id,
        libraryID,
        key: item.key,
        title: item.getDisplayTitle(),
      });
    }
    return result;
  }
  async transaction<T>(action: () => Promise<T>) {
    try {
      return await this.host.DB.executeTransaction(action);
    } catch (error) {
      for (const item of this.touched)
        await item.reload(["primaryData", "tags"], true);
      throw error;
    } finally {
      this.touched.clear();
    }
  }
  async setTags(p: Publication, tags: NativeTag[]) {
    this.host.DB.requireTransaction();
    const item = await this.item(p);
    await item.loadDataType("tags");
    if (
      tagKey(item.getTags().map((t) => ({ tag: t.tag, type: t.type ?? 0 }))) ===
      tagKey(tags)
    )
      return;
    this.touched.add(item);
    item.setTags(tags);
    await item.save({
      skipDateModifiedUpdate: true,
      skipClientDateModifiedUpdate: true,
    });
  }
}

export async function importTagSnapshot(
  parent: Window,
  components: unknown,
  files: {
    stat(path: string): Promise<{ size: number }>;
    readJSON(path: string): Promise<unknown>;
  },
) {
  const native = components as {
    classes: Record<
      string,
      {
        createInstance(type: unknown): {
          init(parent: unknown, title: string, mode: number): void;
          appendFilter(label: string, pattern: string): void;
          open(callback: (result: number) => void): void;
          file: { path: string };
        };
      }
    >;
    interfaces: { nsIFilePicker: { modeOpen: number; returnCancel: number } };
  };
  const picker = native.classes["@mozilla.org/filepicker;1"]!.createInstance(
    native.interfaces.nsIFilePicker,
  );
  picker.init(
    (parent as Window & { browsingContext: unknown }).browsingContext,
    "Restore tag recovery snapshot",
    native.interfaces.nsIFilePicker.modeOpen,
  );
  picker.appendFilter("Tag recovery snapshot JSON", "*.json");
  const result = await new Promise<number>((resolve) => picker.open(resolve));
  if (result === native.interfaces.nsIFilePicker.returnCancel) return undefined;
  if ((await files.stat(picker.file.path)).size > 128 * 1024 * 1024)
    throw new Error("Recovery snapshot exceeds the 128 MiB import limit.");
  return files.readJSON(picker.file.path);
}
