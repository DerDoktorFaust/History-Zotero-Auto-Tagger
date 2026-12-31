import { writeReportAtomically } from "./compact-report.ts";
import { StatisticsService } from "./statistics/service.ts";
import { StatisticsWindow } from "./zotero/statistics-window.ts";
import {
  nativeStatisticsSource,
  selectedStatisticsScope,
  statisticsLibraries,
  selectStatisticsPublications,
  type NativeStatisticsHost,
} from "./zotero/statistics-source.ts";
import { VocabularyExplorerWindow } from "./zotero/vocabulary-explorer.ts";
import type { VocabularySearchHost } from "./zotero/vocabulary-search.ts";
import { sourceSnapshot } from "./history/batch-selection.ts";
import { TagManager } from "./application/operations.ts";
import { nativeTagJournal } from "./zotero/tag-journal.ts";
import {
  NativeManagedTags,
  importTagSnapshot,
  type ManagedTagHost,
} from "./zotero/managed-tags.ts";
import {
  vocabularyService,
  type VocabularyFiles,
} from "./zotero/vocabulary-storage.ts";
import {
  registerHistoryColumn,
  type ColumnHost,
} from "./zotero/history-column.ts";
import { historyConfiguration } from "./zotero/history-context.ts";
import { nativeBatchStorage } from "./zotero/batch-storage.ts";
import {
  nativeDocumentCache,
  nativeEmbeddingCache,
  vocabularyQueryPartition,
  type SemanticFiles,
} from "./zotero/semantic.ts";
import type { BootstrapData, PromptService, ZoteroHost } from "./zotero/api.ts";
import { PdfExtractionService } from "./pdf/extraction.ts";
import {
  ZoteroPdfSource,
  ZoteroAttachmentSource,
  type LocalFiles,
  type PdfHost,
} from "./zotero/pdf-source.ts";
import { VocabularyLoader } from "./vocabulary/engine.ts";
import { DocumentExtraction } from "./document/extraction.ts";
import { nativeEpubOpen } from "./zotero/epub-source.ts";
import { Phase4Commands, type Phase4Host } from "./zotero/phase4.ts";
import {
  prepareTagApplication,
  type NativeTagHost,
} from "./zotero/tag-store.ts";
import { readProfiles, sessionCredentials } from "./llm/profiles.ts";
import { embeddingProfile, readSemanticSettings } from "./semantic/settings.ts";
import { HistoryAutoTaggerPlugin } from "./zotero/plugin.ts";

declare const Zotero: ZoteroHost &
  PdfHost &
  Phase4Host & {
    File: {
      getResourceAsync(uri: string): Promise<string>;
      pathToFile(path: string): unknown;
    };
  };
declare const IOUtils: LocalFiles;
declare const PathUtils: { parent(path: string): string };
interface ChromeHandle {
  destruct(): void;
}
declare const Components: Parameters<typeof nativeEpubOpen>[1] & {
  classes: Record<
    string,
    {
      getService(iface: unknown): {
        registerChrome(manifestURI: unknown, entries: string[][]): ChromeHandle;
      };
    }
  >;
  interfaces: { amIAddonManagerStartup: unknown };
};
declare const ChromeUtils: Parameters<typeof nativeEpubOpen>[2];
declare const Services: {
  prompt: PromptService;
  io: { newURI(uri: string): unknown };
};
let statistics: StatisticsWindow | undefined;
let stopTagObserver: (() => void) | undefined;
let reviewChrome: ChromeHandle | undefined;
let stopHistoryColumn: (() => void) | undefined;
let stopVocabulary: (() => void) | undefined;

const loader = new VocabularyLoader();
const pdfSource = new ZoteroPdfSource(Zotero, IOUtils);
const documents = new DocumentExtraction(
  pdfSource,
  new ZoteroAttachmentSource(Zotero, IOUtils, "epub"),
  (path) => nativeEpubOpen(Zotero, Components, ChromeUtils)(path),
);
const commands = new Phase4Commands(
  Zotero,
  Services.prompt,
  documents,
  (publication, engine, context) =>
    Zotero.HistoryAutoTaggerTags && "DB" in Zotero && "Notifier" in Zotero
      ? prepareTagApplication(
          Zotero as unknown as NativeTagHost,
          publication,
          engine,
          context,
        )
      : Promise.resolve(undefined),
  (text) => {
    const native = Components as unknown as {
      classes: Record<
        string,
        { getService(iface: unknown): { copyString(text: string): void } }
      >;
      interfaces: { nsIClipboardHelper: unknown };
    };
    native.classes["@mozilla.org/widget/clipboardhelper;1"]!.getService(
      native.interfaces.nsIClipboardHelper,
    ).copyString(text);
  },
);
const plugin = new HistoryAutoTaggerPlugin(
  Zotero,
  Services.prompt,
  new PdfExtractionService(pdfSource),
  (rootURI) =>
    Zotero.HistoryAutoTaggerVocabularies
      ? Promise.resolve({
          status: "ready" as const,
          engine: Zotero.HistoryAutoTaggerVocabularies.catalog.active(),
        })
      : loader.load(() =>
          Zotero.File.getResourceAsync(
            rootURI + "vocabulary/scholarly-vocabulary.json",
          ),
        ),
  commands,
);

// The build exposes these methods as global Zotero bootstrap functions.
export async function startup(data: BootstrapData): Promise<void> {
  const cipher = Components as unknown as {
    classes: Record<
      string,
      {
        getService(iface: unknown): {
          encryptString(value: string): string;
          decryptString(value: string): string;
        };
      }
    >;
    interfaces: { nsISecretDecoderRing: unknown };
  };
  const decoder = cipher.classes["@mozilla.org/security/sdr;1"]!.getService(
    cipher.interfaces.nsISecretDecoderRing,
  );
  const credentialKey =
    "extensions.history-zotero-auto-tagger.encryptedCredentials";
  Zotero.HistoryAutoTaggerCredentials = sessionCredentials({
    read() {
      const encrypted = Zotero.Prefs.get(credentialKey, true);
      if (typeof encrypted !== "string" || !encrypted) return undefined;
      try {
        return decoder.decryptString(encrypted);
      } catch {
        throw new Error(
          "Saved API tokens could not be decrypted in this Zotero profile.",
        );
      }
    },
    write(value) {
      if (!Zotero.Prefs.set)
        throw new Error("Credential storage is unavailable.");
      Zotero.Prefs.set(credentialKey, decoder.encryptString(value), true);
    },
  });
  // Reconcile each subsystem independently so malformed saved settings can still
  // be repaired in preferences without disabling the entire plugin at startup.
  let profiles: ReturnType<typeof readProfiles>["profiles"] = [];
  try {
    profiles = readProfiles(Zotero.Prefs).profiles;
  } catch {
    /* Repair in preferences. */
  }
  let embedding: ReturnType<typeof embeddingProfile> | undefined;
  try {
    embedding = embeddingProfile(readSemanticSettings(Zotero.Prefs));
  } catch {
    /* Repair independently. */
  }
  Zotero.HistoryAutoTaggerCredentials.reconcile(
    [...profiles, ...(embedding ? [embedding] : [])],
    "all",
  );
  const profile = (Zotero as unknown as { Profile?: { dir: string } }).Profile
    ?.dir;
  Zotero.HistoryAutoTaggerVocabularies = await vocabularyService(
    await Zotero.File.getResourceAsync(
      data.rootURI + "vocabulary/scholarly-vocabulary.json",
    ),
    profile,
    IOUtils as unknown as VocabularyFiles,
    async (parent, save, filename) => {
      const native = Components as unknown as {
        classes: Record<
          string,
          {
            createInstance(type: unknown): {
              init(parent: unknown, title: string, mode: number): void;
              appendFilter(label: string, pattern: string): void;
              defaultString: string;
              open(callback: (result: number) => void): void;
              file: { path: string };
            };
          }
        >;
        interfaces: {
          nsIFilePicker: {
            modeOpen: number;
            modeSave: number;
            returnCancel: number;
          };
        };
      };
      const picker = native.classes[
        "@mozilla.org/filepicker;1"
      ]!.createInstance(native.interfaces.nsIFilePicker);
      picker.init(
        (parent as (Window & { browsingContext?: unknown }) | null)
          ?.browsingContext,
        save ? "Export controlled vocabulary" : "Import controlled vocabulary",
        save
          ? native.interfaces.nsIFilePicker.modeSave
          : native.interfaces.nsIFilePicker.modeOpen,
      );
      picker.appendFilter("Vocabulary JSON", "*.json");
      if (filename) picker.defaultString = filename;
      const result = await new Promise<number>((resolve) =>
        picker.open(resolve),
      );
      return result === native.interfaces.nsIFilePicker.returnCancel
        ? undefined
        : picker.file.path;
    },
  );
  const explorer = new VocabularyExplorerWindow(
    Zotero.HistoryAutoTaggerVocabularies.catalog,
    Zotero as unknown as VocabularySearchHost,
  );
  Zotero.HistoryAutoTaggerVocabularies.openExplorer = (parent, id, termId) =>
    explorer.open(parent, id, termId);
  Zotero.HistoryAutoTaggerVocabularies.closeExplorer = () => explorer.close();
  stopVocabulary = Zotero.HistoryAutoTaggerVocabularies.catalog.subscribe(() =>
    plugin.setVocabulary({
      status: "ready",
      engine: Zotero.HistoryAutoTaggerVocabularies!.catalog.active(),
    }),
  );
  if (profile) {
    const files = IOUtils as unknown as SemanticFiles & {
      writeUTF8(
        path: string,
        text: string,
        options?: { mode: "append" | "overwrite" },
      ): Promise<void>;
      createUniqueFile(
        parent: string,
        prefix: string,
        permissions: number,
      ): Promise<string>;
      move(source: string, destination: string): Promise<void>;
      remove(path: string, options: { ignoreAbsent: boolean }): Promise<void>;
    };
    Zotero.HistoryAutoTaggerBatches = {
      ...nativeBatchStorage(profile, files, Zotero.Prefs),
      async export(name, chunks, parent) {
        const native = Components as unknown as {
          classes: Record<
            string,
            {
              createInstance(iface: unknown): {
                init(parent: unknown, title: string, mode: unknown): void;
                defaultString: string;
                appendFilter(label: string, pattern: string): void;
                open(callback: (result: number) => void): void;
                file: { path: string } | null;
              };
            }
          >;
          interfaces: {
            nsIFilePicker: {
              modeSave: number;
              returnCancel: number;
              returnOK: number;
              returnReplace: number;
            };
          };
        };
        const picker = native.classes[
          "@mozilla.org/filepicker;1"
        ]!.createInstance(native.interfaces.nsIFilePicker);
        picker.init(
          (parent as Window & { browsingContext: unknown }).browsingContext,
          "Export classification report",
          native.interfaces.nsIFilePicker.modeSave,
        );
        picker.defaultString = name;
        picker.appendFilter(
          name.endsWith(".json")
            ? "JSON report"
            : name.endsWith(".csv")
              ? "CSV statistics"
              : "Markdown report",
          name.endsWith(".json")
            ? "*.json"
            : name.endsWith(".csv")
              ? "*.csv"
              : "*.md",
        );
        const destination = await new Promise<string | undefined>(
          (resolve, reject) => {
            picker.open((result) => {
              try {
                const { returnCancel, returnOK, returnReplace } =
                  native.interfaces.nsIFilePicker;
                if (result === returnCancel) return resolve(undefined);
                const path = picker.file?.path;
                if (!path || (result !== returnOK && result !== returnReplace))
                  throw new Error(
                    "The save dialog did not return a destination.",
                  );
                resolve(path);
              } catch (error) {
                reject(error);
              }
            });
          },
        );
        if (!destination) return;
        await writeReportAtomically(destination, chunks, {
          createTemporary: () =>
            files.createUniqueFile(
              PathUtils.parent(destination),
              ".history-auto-tagger-export.tmp",
              0o600,
            ),
          append: (path, text) =>
            files.writeUTF8(path, text, { mode: "append" }),
          commit: (path) => files.move(path, destination),
          discard: async (path) => {
            await files.remove(path, { ignoreAbsent: true });
          },
        });
        return destination;
      },
    };
  }
  if (profile) {
    const native = Zotero as unknown as ManagedTagHost;
    if (
      typeof native.Items?.getAll === "function" &&
      typeof native.Libraries?.getAll === "function" &&
      native.DB &&
      native.Notifier
    ) {
      const api = new NativeManagedTags(native, async (target) => {
        if (
          target.expectedVocabulary &&
          target.expectedVocabulary !==
            Zotero.HistoryAutoTaggerVocabularies?.catalog.active().identity
              .fingerprint
        )
          throw new Error(
            "Active vocabulary changed after consolidation preview. Create a fresh preview.",
          );
        if (!target.expectedSources) return;
        const sources = await documents.inspectSources(target.publication);
        if (
          !target.expectedSources.complete ||
          !sources ||
          sourceSnapshot(sources).fingerprint !==
            target.expectedSources.fingerprint
        )
          throw new Error(
            "Classification source attachment state changed or cannot be verified.",
          );
      });
      const manager = new TagManager(
        api,
        nativeTagJournal(profile, IOUtils as unknown as SemanticFiles),
      );
      Zotero.HistoryAutoTaggerTags = manager;
      Zotero.HistoryAutoTaggerImportTags = (parent) =>
        importTagSnapshot(
          parent,
          Components,
          IOUtils as unknown as Parameters<typeof importTagSnapshot>[2],
        );
      stopTagObserver = api.observe((publication, changedTags) => {
        void manager
          .externalChanged(publication, changedTags)
          .catch(() =>
            Zotero.logError(
              new Error(
                "Tag ownership invalidation could not be saved. Recheck tags before generated-tag removal.",
              ),
            ),
          );
      });
      await manager
        .recover()
        .catch(() =>
          Zotero.logError(
            new Error(
              "Tag operation recovery records are unreadable; originals were preserved and no tags changed.",
            ),
          ),
        );
    }
  }
  await Zotero.HistoryAutoTaggerBatches?.recover?.().catch(() =>
    Zotero.logError(
      new Error(
        "Batch queue recovery failed; saved files were preserved. Open Classification History to inspect.",
      ),
    ),
  );
  if (profile) {
    const catalog = Zotero.HistoryAutoTaggerVocabularies.catalog;
    const builtinPartition = vocabularyQueryPartition(catalog.builtin);
    const cacheFor = (
      engine: import("./vocabulary/engine.ts").VocabularyEngine,
    ) => {
      const partition = vocabularyQueryPartition(engine);
      return nativeEmbeddingCache(
        profile,
        IOUtils as unknown as SemanticFiles,
        partition === builtinPartition ? undefined : partition,
      );
    };
    Zotero.HistoryAutoTaggerSemantic = {
      openStorageLocation: async () => {
        (Zotero.File.pathToFile(profile) as { launch(): void }).launch();
      },
      get cache() {
        return cacheFor(catalog.active());
      },
      cacheFor,
      documents: nativeDocumentCache(
        profile,
        IOUtils as unknown as SemanticFiles,
        Zotero.Prefs,
      ),
      vocabulary: async () => catalog.active(),
    };
  }
  if (Zotero.HistoryAutoTaggerBatches) {
    const native = Zotero as unknown as NativeStatisticsHost;
    const catalog = Zotero.HistoryAutoTaggerVocabularies.catalog;
    const storage = Zotero.HistoryAutoTaggerBatches;
    statistics = new StatisticsWindow(
      new StatisticsService(
        catalog,
        nativeStatisticsSource(
          native,
          storage,
          Zotero.HistoryAutoTaggerTags,
          (publication) => documents.inspectSources(publication),
          () => historyConfiguration(Zotero, catalog.active().identity),
          () => commands.statisticsBusy,
        ),
      ),
      {
        libraries: () => statisticsLibraries(native),
        selected: (collection) => selectedStatisticsScope(native, collection),
        select: (scope, ids) =>
          selectStatisticsPublications(
            native,
            scope,
            ids,
            new Map(
              statistics?.service
                .peek(scope)
                ?.publications.map((p) => [p.id, p.key]) ?? [],
            ),
          ),
        export: async (name, chunks, parent) => {
          await storage.export(name, chunks, parent);
        },
        explorer: (parent, id, termId) => explorer.open(parent, id, termId),
        manager: (parent) => commands.classificationManager(parent),
      },
    );
    Zotero.HistoryAutoTaggerStatistics = statistics;
  }
  try {
    reviewChrome ??= Components.classes[
      "@mozilla.org/addons/addon-manager-startup;1"
    ]!.getService(Components.interfaces.amIAddonManagerStartup).registerChrome(
      Services.io.newURI(data.rootURI + "manifest.json"),
      [["content", "history-auto-tagger", data.rootURI + "content/"]],
    );
    await plugin.startup(data);
    if (Zotero.HistoryAutoTaggerBatches) {
      try {
        const vocabulary = await Zotero.HistoryAutoTaggerSemantic?.vocabulary();
        stopHistoryColumn = await registerHistoryColumn(
          Zotero as unknown as ColumnHost,
          Zotero.HistoryAutoTaggerBatches,
          data.id,
          () =>
            historyConfiguration(
              Zotero,
              Zotero.HistoryAutoTaggerVocabularies?.catalog.active().identity ??
                vocabulary?.identity,
            ),
          Zotero.HistoryAutoTaggerTags,
        );
      } catch {
        Zotero.logError(
          new Error(
            "Classification column unavailable; history remains accessible.",
          ),
        );
      }
    }
  } catch (error) {
    stopTagObserver?.();
    stopTagObserver = undefined;
    Zotero.HistoryAutoTaggerTags?.cancel();
    Zotero.HistoryAutoTaggerCredentials?.clear();
    delete Zotero.HistoryAutoTaggerCredentials;
    stopVocabulary?.();
    stopVocabulary = undefined;
    Zotero.HistoryAutoTaggerVocabularies?.closeExplorer?.();
    delete Zotero.HistoryAutoTaggerVocabularies;
    statistics?.dispose();
    statistics = undefined;
    delete Zotero.HistoryAutoTaggerStatistics;
    delete Zotero.HistoryAutoTaggerSemantic;
    delete Zotero.HistoryAutoTaggerBatches;
    delete Zotero.HistoryAutoTaggerTags;
    delete Zotero.HistoryAutoTaggerImportTags;
    reviewChrome?.destruct();
    reviewChrome = undefined;
    throw error;
  }
}

export function shutdown(): void {
  try {
    Zotero.HistoryAutoTaggerTags?.cancel();
    stopTagObserver?.();
    stopTagObserver = undefined;
    stopHistoryColumn?.();
    stopHistoryColumn = undefined;
    plugin.shutdown();
  } finally {
    reviewChrome?.destruct();
    reviewChrome = undefined;
    Zotero.HistoryAutoTaggerCredentials?.clear();
    delete Zotero.HistoryAutoTaggerCredentials;
    stopVocabulary?.();
    stopVocabulary = undefined;
    Zotero.HistoryAutoTaggerVocabularies?.closeExplorer?.();
    delete Zotero.HistoryAutoTaggerVocabularies;
    statistics?.dispose();
    statistics = undefined;
    delete Zotero.HistoryAutoTaggerStatistics;
    delete Zotero.HistoryAutoTaggerSemantic;
    delete Zotero.HistoryAutoTaggerBatches;
    delete Zotero.HistoryAutoTaggerTags;
    delete Zotero.HistoryAutoTaggerImportTags;
  }
}
