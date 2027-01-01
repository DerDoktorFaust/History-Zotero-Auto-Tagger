import { contentFingerprint } from "../vocabulary/fingerprint.ts";
import { managedDocumentCache } from "./document-cache-storage.ts";
import { type LocalCacheStatistics } from "../semantic/cache-management.ts";
import type { Preferences } from "../llm/settings.ts";
import type { DocumentCache } from "../semantic/document-cache.ts";
import { EmbeddingClient } from "../semantic/client.ts";
import {
  type EmbeddingCache,
  vocabularyKey,
  validateCache,
} from "../semantic/cache.ts";
import {
  SemanticService,
  type SemanticRetrieval,
} from "../semantic/service.ts";
import {
  embeddingProfile,
  readSemanticSettings,
  semanticToken,
  validateSemanticSettings,
  type SemanticSettings,
} from "../semantic/settings.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import type { ConnectionHost } from "../llm/profiles.ts";
import { zoteroTransport } from "./local-transport.ts";
import type { Transport } from "../llm/client.ts";

export interface SemanticHost extends ConnectionHost {
  HistoryAutoTaggerSemantic?: {
    cache: EmbeddingCache;
    cacheFor?(engine: VocabularyEngine): EmbeddingCache;
    documents?: DocumentCache;
    vocabulary(): Promise<VocabularyEngine>;
    openStorageLocation?(): Promise<void>;
  };
}
export interface SemanticFiles {
  exists(path: string): Promise<boolean>;
  stat?(path: string): Promise<{ size: number; lastModified?: number }>;
  remove?(path: string, options: { ignoreAbsent: boolean }): Promise<unknown>;
  readJSON(path: string): Promise<unknown>;
  writeUTF8?(
    path: string,
    value: string,
    options: { tmpPath: string },
  ): Promise<unknown>;
  writeJSON(
    path: string,
    value: unknown,
    options: { tmpPath: string },
  ): Promise<unknown>;
}
export function nativeEmbeddingCache(
  profile: string,
  files: SemanticFiles,
  partition?: string,
): EmbeddingCache {
  if (partition && !/^[a-f0-9]{64}$/u.test(partition))
    throw new Error("Invalid vocabulary cache partition.");
  const path =
    profile +
    `/history-auto-tagger-vocabulary-embeddings${partition ? "-" + partition : ""}-v1.json`;
  let parsed:
    | { size: number; lastModified: number; value: unknown }
    | undefined;
  let revision = 0;
  const stamp = async () => {
    try {
      return await files.stat?.(path);
    } catch {
      return undefined;
    }
  };
  return {
    async read() {
      const operation = revision;
      const before = await stamp();
      if (
        parsed &&
        before &&
        before.lastModified !== undefined &&
        before.size === parsed.size &&
        before.lastModified === parsed.lastModified
      )
        return parsed.value;
      parsed = undefined;
      if (!(await files.exists(path))) return undefined;
      const value = await files.readJSON(path);
      const after = await stamp();
      if (
        operation === revision &&
        before?.lastModified !== undefined &&
        before.size === after?.size &&
        before.lastModified === after.lastModified
      )
        parsed = {
          size: before.size,
          lastModified: before.lastModified,
          value,
        };
      return value;
    },
    async write(value) {
      revision++;
      parsed = undefined;
      await files.writeJSON(path, value, { tmpPath: path + ".tmp" });
    },
    clear() {
      revision++;
      parsed = undefined;
      return clearLocalCache(files, path);
    },
    statistics: () => localCacheStatistics(files, path, "vocabulary"),
  };
}
export function embeddingClient(
  host: SemanticHost,
  settings: SemanticSettings,
  token = semanticToken(host, settings),
) {
  return new EmbeddingClient(
    settings,
    zoteroTransport(embeddingProfile(settings), token, undefined, "embeddings"),
  );
}
export function nativeSemanticRetrieval(
  host: SemanticHost,
  settings: SemanticSettings,
  documentOverride?: DocumentCache,
): SemanticRetrieval {
  if (!host.HistoryAutoTaggerSemantic)
    throw new Error("Semantic cache storage is unavailable in this session.");
  const configured = Object.freeze(validateSemanticSettings(settings)),
    native = host.HistoryAutoTaggerSemantic;
  const defaultCache = native.cache;
  const sharedDocuments =
    documentOverride ?? host.HistoryAutoTaggerSemantic.documents;
  const documentLimit = sharedDocuments?.limitBytes?.();
  const documents =
    sharedDocuments && documentLimit !== undefined
      ? { ...sharedDocuments, limitBytes: () => documentLimit }
      : sharedDocuments;
  // Capture credentials for this job without requiring them for offline cache
  // hits. Later preferences edits apply only to subsequent retrieval instances.
  let token: string | undefined;
  try {
    token = host.HistoryAutoTaggerCredentials?.get(
      embeddingProfile(configured),
    );
  } catch {
    /* Missing/locked credentials matter only if transport is needed. */
  }
  const caches = new WeakMap<VocabularyEngine, EmbeddingCache>();
  return {
    prepare: (engine, passages, cancel, progress) => {
      let cache = caches.get(engine);
      if (!cache) {
        cache = native.cacheFor?.(engine) ?? defaultCache;
        caches.set(engine, cache);
      }
      let transport: Transport | undefined;
      const client = new EmbeddingClient(configured, (...args) => {
        if (configured.auth === "bearer" && !token)
          throw new Error(
            "Embedding authentication requires a saved token for this endpoint.",
          );
        transport ??= zoteroTransport(
          embeddingProfile(configured),
          token,
          undefined,
          "embeddings",
        );
        return transport(...args);
      });
      return new SemanticService(client, cache, documents).prepare(
        engine,
        passages,
        cancel,
        progress,
      );
    },
  };
}
export async function embeddingCacheStatus(
  host: SemanticHost,
  settings = readSemanticSettings(host.Prefs),
  engine?: VocabularyEngine,
): Promise<string> {
  const native = host.HistoryAutoTaggerSemantic;
  if (!native) return "Vocabulary embedding cache is unavailable.";
  try {
    engine ??= await native.vocabulary();
    const saved = await (native.cacheFor?.(engine) ?? native.cache).read();
    if (!saved)
      return "Vocabulary embedding cache: empty; built on the first enabled classification or Rebuild.";
    const c = saved as { dimensions: number; responseModel?: string };
    validateCache(
      saved,
      vocabularyKey(engine.vocabulary, settings),
      engine.vocabulary.terms.map((t) => t.id),
      c.dimensions,
      c.responseModel,
    );
    return `Vocabulary embedding cache: ready (${engine.vocabulary.terms.length} terms, ${c.dimensions} dimensions). Complete compatible caches work offline; live compatibility is checked when vectors or compatibility metadata are missing.`;
  } catch {
    return "Vocabulary embedding cache: stale, incompatible or unreadable; it will be rebuilt on use.";
  }
}

export function nativeDocumentCache(
  profile: string,
  files: SemanticFiles,
  prefs?: Preferences,
): DocumentCache {
  const path = profile + "/history-auto-tagger-document-embeddings-v1.json";
  return managedDocumentCache(profile, files, prefs, () =>
    localCacheStatistics(files, path, "documents"),
  );
}

async function clearLocalCache(
  files: SemanticFiles,
  path: string,
): Promise<void> {
  if (files.remove) await files.remove(path, { ignoreAbsent: true });
  else await files.writeJSON(path, null, { tmpPath: path + ".tmp" });
}
/** Local disk metadata and stored vector counts only; never constructs a model client. */
export async function localCacheStatistics(
  files: SemanticFiles,
  path: string,
  kind: "vocabulary" | "documents",
): Promise<LocalCacheStatistics> {
  const result: LocalCacheStatistics = {
    present: false,
    bytes: 0,
    vectors: 0,
    compatibility: "missing",
    state: "empty",
  };
  try {
    if (!(await files.exists(path))) return result;
    result.present = true;
    result.bytes = null;
    if (files.stat) {
      const size = (await files.stat(path)).size;
      if (Number.isSafeInteger(size) && size >= 0) result.bytes = size;
    }
    const raw = (await files.readJSON(path)) as {
      version?: unknown;
      key?: unknown;
      entries?: unknown;
      vectors?: unknown;
      dimensions?: unknown;
      compatibility?: unknown;
    } | null;
    if (!raw) return result;
    if (raw.version !== 1) throw new Error("Unrecognized local cache format.");
    const entries = kind === "documents" ? raw.entries : raw.vectors;
    if (!Array.isArray(entries)) throw new Error("Invalid local vector list.");
    result.vectors = entries.length;
    result.state = entries.length ? "stored" : "empty";
    if (
      Number.isSafeInteger(raw.dimensions) &&
      Number(raw.dimensions) > 0 &&
      Number(raw.dimensions) <= 16384
    )
      result.dimensions = Number(raw.dimensions);
    const compatibility = raw.compatibility as
      | { input?: unknown; vector?: unknown }
      | undefined;
    result.compatibility = !compatibility
      ? "missing"
      : typeof compatibility.input === "string" &&
          Array.isArray(compatibility.vector)
        ? "recorded"
        : "unknown";
    if (typeof raw.key === "string") {
      try {
        const model = (JSON.parse(raw.key) as { model?: unknown }).model;
        if (
          typeof model === "string" &&
          model.length <= 500 &&
          !/[\p{Cc}]/u.test(model)
        )
          result.model = model;
      } catch {
        /* Display statistics do not authorize reuse. */
      }
    }
  } catch {
    if (!result.present) result.bytes = null;
    result.state = "unreadable";
    result.vectors = null;
    result.compatibility = "unknown";
  }
  return result;
}

export function vocabularyQueryPartition(engine: VocabularyEngine): string {
  return contentFingerprint(
    engine.vocabulary.terms.map((t) => [
      t.id,
      t.facet,
      t.label,
      t.definition,
      t.scope_note,
      t.aliases,
    ]),
  );
}
