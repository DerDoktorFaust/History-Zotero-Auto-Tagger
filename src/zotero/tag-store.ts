import type { TagManager } from "../application/operations.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import type { Publication } from "../pdf/extraction.ts";
import type { ClassificationReview } from "../review/state.ts";
import {
  TagApplication,
  tagKey,
  type ItemSnapshot,
  type NativeTag,
  type TagStore,
} from "../application/service.ts";
export interface NativeTagItem {
  id: number;
  libraryID: number;
  key: string;
  deleted?: boolean;
  isFeedItem?: boolean;
  isRegularItem(): boolean;
  isEditable(): boolean;
  hasChanged(): boolean;
  getDisplayTitle(): string;
  getTags(): NativeTag[];
  hasTag(tag: string): boolean;
  loadDataType(type: string, reload?: boolean): Promise<void>;
  reload(types: string[], force: boolean): Promise<void>;
  addTag(tag: string, type: number): boolean;
  removeTag(tag: string): boolean;
  save(options: {
    skipDateModifiedUpdate: boolean;
    skipClientDateModifiedUpdate: boolean;
  }): Promise<unknown>;
}
export interface NativeTagHost {
  HistoryAutoTaggerTags?: TagManager;
  HistoryAutoTaggerBatches?: import("../batch.ts").BatchStorage;
  Items: { getAsync(id: number): Promise<unknown> };
  Libraries: {
    get(id: number): { editable: boolean; libraryType?: string } | undefined;
  };
  DB: {
    columnQueryAsync(sql: string, params?: unknown[]): Promise<unknown[]>;
    requireTransaction(): void;
    executeTransaction<T>(action: () => Promise<T>): Promise<T>;
  };
  Notifier: {
    registerObserver(
      observer: { notify(event: string, type: string, ids: number[]): void },
      types: string[],
      id: string,
    ): string;
    unregisterObserver(id: string): void;
  };
}
export interface PreparedApplication {
  create(review: ClassificationReview): TagApplication;
  dispose(): void;
}
export type PrepareApplication = (
  publication: Publication,
  engine: VocabularyEngine,
  context?: { classificationID?: string },
) => Promise<PreparedApplication | undefined>;

/** SQL reads supply fresh persisted state; all writes use Item APIs in one native transaction. */
export class ZoteroTagStore implements TagStore {
  private disposed = false;
  private generation = 0;
  private readonly observer: string;
  private readonly columns = new Map<string, Promise<string[]>>();
  private readonly touched = new Set<NativeTagItem>();
  constructor(
    private readonly host: NativeTagHost,
    private readonly publication: Publication,
  ) {
    this.observer = host.Notifier.registerObserver(
      {
        notify: (_event, _type, ids) => {
          if (ids.includes(publication.id)) this.generation++;
        },
      },
      ["item"],
      "history-auto-tagger-application",
    );
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.host.Notifier.unregisterObserver(this.observer);
  }
  private async item(publication: Publication): Promise<NativeTagItem> {
    if (this.disposed) throw new Error("The classification review was closed.");
    if (
      publication.id !== this.publication.id ||
      publication.key !== this.publication.key ||
      publication.libraryID !== this.publication.libraryID
    )
      throw new Error("Application belongs to a different publication.");
    const item = (await this.host.Items.getAsync(publication.id)) as
      | NativeTagItem
      | undefined;
    const library = this.host.Libraries.get(publication.libraryID);
    if (
      !item ||
      item.id !== publication.id ||
      item.key !== publication.key ||
      item.libraryID !== publication.libraryID ||
      item.deleted ||
      item.isFeedItem ||
      !item.isRegularItem() ||
      !library?.editable ||
      library.libraryType === "feed" ||
      !item.isEditable()
    )
      throw new Error(
        "The publication no longer exists in its original writable library.",
      );
    if (item.hasChanged())
      throw new Error(
        "The item has unsaved changes. Save them and classify it again.",
      );
    return item;
  }
  private async rows(table: string, where: string, params: unknown[]) {
    let columns = this.columns.get(table);
    if (!columns) {
      columns = this.host.DB.columnQueryAsync(
        "SELECT name FROM pragma_table_info(?)",
        [table],
      ).then((values) => values.map(String));
      this.columns.set(table, columns);
    }
    const names = await columns;
    return this.host.DB.columnQueryAsync(
      `SELECT json_array(${names.map((n) => `"${n}"`).join(",")}) FROM ${table} WHERE ${where} ORDER BY ROWID`,
      params,
    );
  }
  async snapshot(publication: Publication): Promise<ItemSnapshot> {
    const item = await this.item(publication);
    const primary = await this.host.DB.columnQueryAsync(
      "SELECT json_array(itemID,libraryID,key,itemTypeID,dateAdded,dateModified,clientDateModified,version,synced) FROM items WHERE itemID=?",
      [publication.id],
    );
    const row = primary.length
      ? (JSON.parse(String(primary[0])) as unknown[])
      : [];
    const deleted = await this.host.DB.columnQueryAsync(
      "SELECT itemID FROM deletedItems WHERE itemID=?",
      [publication.id],
    );
    if (
      row[0] !== publication.id ||
      row[1] !== publication.libraryID ||
      row[2] !== publication.key ||
      deleted.length
    )
      throw new Error(
        "The publication identity or library membership changed.",
      );
    const tags: NativeTag[] = (
      await this.host.DB.columnQueryAsync(
        "SELECT json_array(name,type) FROM itemTags JOIN tags USING(tagID) WHERE itemID=? ORDER BY name,type",
        [publication.id],
      )
    ).map((value) => {
      const [tag, type] = JSON.parse(String(value));
      return { tag: String(tag), type: Number(type) };
    });
    const creatorIDs = await this.host.DB.columnQueryAsync(
      "SELECT creatorID FROM itemCreators WHERE itemID=? ORDER BY creatorID",
      [publication.id],
    );
    const data = await Promise.all(
      ["itemData", "itemCreators", "collectionItems", "itemRelations"].map(
        (table) =>
          table === "itemData"
            ? this.host.DB.columnQueryAsync(
                "SELECT json_array(fieldID,value) FROM itemData JOIN itemDataValues USING(valueID) WHERE itemID=? ORDER BY fieldID",
                [publication.id],
              )
            : this.rows(table, "itemID=?", [publication.id]),
      ),
    );
    const creators = creatorIDs.length
      ? await this.rows(
          "creators",
          `creatorID IN (${creatorIDs.map(() => "?").join(",")})`,
          creatorIDs,
        )
      : [];
    const children = await this.host.DB.columnQueryAsync(
      "SELECT itemID FROM itemAttachments WHERE parentItemID=? UNION SELECT itemID FROM itemNotes WHERE parentItemID=? ORDER BY itemID",
      [publication.id, publication.id],
    );
    const content = JSON.stringify([row.slice(0, 8), data, creators, children]);
    if (item.hasChanged() || this.disposed)
      throw new Error("The item or review changed during validation.");
    return {
      publication: { ...publication },
      tags,
      content,
      revision: JSON.stringify([
        content,
        row[8],
        tagKey(tags),
        this.generation,
      ]),
    };
  }
  async transaction<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await this.host.DB.executeTransaction(action);
    } catch (error) {
      // Discard only this operation's unsaved tag/primary cache changes after rollback.
      for (const item of this.touched)
        await item.reload(["primaryData", "tags"], true);
      throw error;
    } finally {
      this.touched.clear();
    }
  }
  async change(
    publication: Publication,
    additions: readonly string[],
    removals: readonly string[],
  ) {
    this.host.DB.requireTransaction();
    const item = await this.item(publication);
    await item.loadDataType("tags", true);
    if (item.hasChanged() || this.disposed)
      throw new Error("The publication changed during application.");
    this.touched.add(item);
    for (const tag of additions) if (!item.hasTag(tag)) item.addTag(tag, 0);
    for (const tag of removals) item.removeTag(tag);
    await item.save({
      skipDateModifiedUpdate: true,
      skipClientDateModifiedUpdate: true,
    });
  }
}
export async function prepareTagApplication(
  host: NativeTagHost,
  publication: Publication,
  engine: VocabularyEngine,
  context?: { classificationID?: string },
): Promise<PreparedApplication> {
  const store = new ZoteroTagStore(host, publication);
  try {
    const baseline = await host.DB.executeTransaction(() =>
      store.snapshot(publication),
    );
    return {
      create: (review) =>
        new TagApplication(
          engine,
          store,
          baseline,
          review,
          host.HistoryAutoTaggerTags
            ? {
                apply: async (_before, accepted, validate) => {
                  const manager = host.HistoryAutoTaggerTags!;
                  const saved = context?.classificationID
                    ? await host.HistoryAutoTaggerBatches?.load?.(
                        context.classificationID,
                      )
                    : undefined;
                  const entry = saved?.entries.find(
                    (e) =>
                      e.libraryID === publication.libraryID &&
                      e.key === publication.key,
                  );
                  if (context?.classificationID && !entry)
                    throw new Error(
                      "Original classification history is unavailable. Reopen current results before applying tags.",
                    );
                  if (entry?.history?.outdated)
                    throw new Error(
                      "Classification source state is outdated. Reclassify before applying tags.",
                    );
                  const op = await manager.prepare(
                    "add",
                    [
                      {
                        publication,
                        accepted: accepted.map((t) => ({
                          ...t,
                          vocabulary: engine.identity.fingerprint,
                        })),
                        classificationID: context?.classificationID,
                        expectedSource: entry?.history?.metadataFingerprint,
                        expectedSources: entry?.history?.sourceSnapshot,
                      },
                    ],
                    {},
                    validate,
                  );
                  const result = await manager.execute(op.id, validate);
                  if (result.state !== "completed")
                    throw new Error(
                      "Tag operation has conflicts or was interrupted. Inspect Tag Application History; committed work is retained.",
                    );
                  return op.id;
                },
                undo: async (id) => {
                  const manager = host.HistoryAutoTaggerTags!,
                    op = await manager.undo(id);
                  const result = await manager.execute(op.id);
                  if (result.state !== "completed")
                    throw new Error(
                      "Undo preserved conflicting changes. Inspect Tag Application History for details.",
                    );
                },
              }
            : undefined,
        ),
      dispose: () => store.dispose(),
    };
  } catch (error) {
    store.dispose();
    throw error;
  }
}
