import type { Preferences } from "../llm/settings.ts";
import type { DocumentCache } from "../semantic/document-cache.ts";
import { invalidateEmbeddingStatus } from "../semantic/preembedding.ts";
import {
  readDocumentCacheLimitMiB,
  MIB,
  type LocalCacheStatistics,
} from "../semantic/cache-management.ts";
import type { SemanticFiles } from "./semantic.ts";

interface Stamp {
  size: number;
  lastModified?: number;
}
interface CacheData {
  revision?: string;
  entries: { input: string; lastUsed?: number; [key: string]: unknown }[];
  [key: string]: unknown;
}
interface UsageIndex {
  version: 1;
  revision?: string;
  stamp?: Stamp;
  count: number;
  tick: number;
  uses: Record<string, number>;
  summary: LocalCacheStatistics;
}
const use = (value: unknown, fallback = 0) =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value < Number.MAX_SAFE_INTEGER - 1
    ? value
    : fallback;
function sameStamp(a?: Stamp, b?: Stamp): boolean {
  return (
    !!a &&
    !!b &&
    a.size === b.size &&
    a.lastModified !== undefined &&
    a.lastModified === b.lastModified
  );
}
function summary(raw: CacheData): LocalCacheStatistics {
  let model: string | undefined;
  try {
    const parsed = JSON.parse(String(raw.key)) as { model?: unknown };
    if (typeof parsed.model === "string" && parsed.model.length <= 500)
      model = parsed.model;
  } catch {
    /* Display metadata is optional. */
  }
  return {
    present: true,
    bytes: null,
    vectors: raw.entries.length,
    state: raw.entries.length ? "stored" : "empty",
    compatibility: raw.compatibility ? "recorded" : "missing",
    model,
    ...(Number.isSafeInteger(raw.dimensions)
      ? { dimensions: Number(raw.dimensions) }
      : {}),
  };
}
function validSummary(index: UsageIndex): boolean {
  const value = index.summary;
  return (
    !!value &&
    typeof value === "object" &&
    value.vectors === index.count &&
    ["empty", "stored"].includes(value.state) &&
    ["recorded", "missing", "unknown"].includes(value.compatibility) &&
    (value.model === undefined ||
      (typeof value.model === "string" && value.model.length <= 500))
  );
}
/** Vectors retain their existing file/identity. The sidecar stores only entry indexes,
 * access counters and display statistics, never source text or classification results. */
export function managedDocumentCache(
  profile: string,
  files: SemanticFiles,
  prefs: Preferences | undefined,
  inspect: () => Promise<LocalCacheStatistics>,
): DocumentCache {
  const path = profile + "/history-auto-tagger-document-embeddings-v1.json";
  const usagePath =
    profile + "/history-auto-tagger-document-embeddings-lru-v1.json";
  let current:
    | {
        raw: CacheData;
        stamp?: Stamp;
        index?: UsageIndex;
        entries?: CacheData["entries"];
      }
    | undefined;
  let sequence = 0,
    lifecycle = 0;
  const revision = () =>
    `${Date.now().toString(36)}-${(++sequence).toString(36)}-${Math.random().toString(36).slice(2)}`
      .padEnd(32, "0")
      .slice(0, 32);
  const stat = async (file: string): Promise<Stamp | undefined> => {
    if (!files.stat) return undefined;
    try {
      const value = await files.stat(file);
      return Number.isSafeInteger(value.size) && value.size >= 0
        ? {
            size: value.size,
            ...(Number.isFinite(value.lastModified)
              ? { lastModified: value.lastModified }
              : {}),
          }
        : undefined;
    } catch {
      return undefined;
    }
  };
  const remove = async (file: string) => {
    if (files.remove) await files.remove(file, { ignoreAbsent: true });
    else if (await files.exists(file))
      await files.writeJSON(file, null, { tmpPath: file + ".tmp" });
  };
  const readIndex = async (): Promise<UsageIndex | undefined> => {
    try {
      if (!(await files.exists(usagePath))) return undefined;
      const value = (await files.readJSON(usagePath)) as UsageIndex | null;
      if (
        !value ||
        value.version !== 1 ||
        !Number.isSafeInteger(value.count) ||
        value.count < 0 ||
        !value.uses ||
        typeof value.uses !== "object" ||
        Array.isArray(value.uses)
      )
        return undefined;
      return value;
    } catch {
      return undefined;
    }
  };
  const makeIndex = (
    raw: CacheData,
    stamp: Stamp | undefined,
    uses: Record<string, number>,
    tick: number,
  ): UsageIndex => ({
    version: 1,
    revision: raw.revision,
    stamp,
    count: raw.entries.length,
    tick,
    uses,
    summary: summary(raw),
  });
  const writeIndex = async (value: UsageIndex) => {
    await files.writeJSON(usagePath, value, { tmpPath: usagePath + ".tmp" });
  };
  return {
    async read() {
      const previous = current;
      const operation = lifecycle;
      current = undefined;
      if (!(await files.exists(path))) return undefined;
      const before = await stat(path);
      const reuse = previous && sameStamp(previous.stamp, before);
      const raw = reuse
        ? previous.raw
        : ((await files.readJSON(path)) as CacheData | null);
      if (!raw || !Array.isArray(raw.entries)) return raw;
      const stamp = reuse ? before : await stat(path),
        candidate = await readIndex();
      const index =
        candidate &&
        candidate.count === raw.entries.length &&
        (typeof raw.revision === "string"
          ? candidate.revision === raw.revision
          : sameStamp(stamp, candidate.stamp))
          ? candidate
          : undefined;
      // Missing/corrupt LRU data falls back to the existing insertion order.
      const entries = raw.entries.map((entry, i) =>
        entry && typeof entry === "object"
          ? {
              ...entry,
              lastUsed: use(index?.uses[String(i)], use(entry.lastUsed, i + 1)),
            }
          : entry,
      );
      if (operation === lifecycle)
        current = {
          raw,
          entries,
          stamp: sameStamp(before, stamp) ? stamp : undefined,
          index,
        };
      return { ...raw, entries };
    },
    async write(value) {
      invalidateEmbeddingStatus(prefs);
      const operation = ++lifecycle;
      current = undefined;
      const raw =
        value &&
        typeof value === "object" &&
        Array.isArray((value as CacheData).entries)
          ? { ...(value as CacheData), revision: revision() }
          : value;
      await files.writeJSON(path, raw, { tmpPath: path + ".tmp" });
      if (operation !== lifecycle) return;
      if (
        !raw ||
        typeof raw !== "object" ||
        !Array.isArray((raw as CacheData).entries)
      ) {
        await remove(usagePath);
        return;
      }
      const data = raw as CacheData,
        stamp = await stat(path);
      const tick = data.entries.reduce(
        (maximum, entry) => Math.max(maximum, use(entry?.lastUsed)),
        Date.now(),
      );
      const index = makeIndex(data, stamp, {}, tick);
      await writeIndex(index);
      if (operation === lifecycle) current = { raw: data, stamp, index };
    },
    async touch(inputs) {
      const snapshot = current,
        operation = lifecycle;
      if (!snapshot || !(await files.exists(path))) return;
      const wanted = new Set(inputs),
        uses: Record<string, number> = Object.create(null) as Record<
          string,
          number
        >;
      for (const [index, value] of Object.entries(snapshot.index?.uses ?? {}))
        if (
          /^\d+$/u.test(index) &&
          Number(index) < snapshot.raw.entries.length &&
          use(value)
        )
          uses[index] = value;
      const maximum = (snapshot.entries ?? snapshot.raw.entries).reduce(
        (value, entry) => Math.max(value, use(entry?.lastUsed)),
        Math.max(Date.now(), use(snapshot.index?.tick)),
      );
      const tick = Math.min(Number.MAX_SAFE_INTEGER - 2, maximum + 1);
      snapshot.raw.entries.forEach((entry, i) => {
        if (wanted.has(entry?.input)) uses[String(i)] = tick;
      });
      // Native IOUtils supplies a modification stamp. Adapters without it need
      // a one-time revision marker to bind old index positions safely.
      if (
        !snapshot.raw.revision &&
        snapshot.stamp?.lastModified === undefined
      ) {
        if (operation !== lifecycle) return;
        snapshot.raw = { ...snapshot.raw, revision: revision() };
        await files.writeJSON(path, snapshot.raw, { tmpPath: path + ".tmp" });
        snapshot.stamp = await stat(path);
      }
      if (
        operation !== lifecycle ||
        current !== snapshot ||
        !(await files.exists(path))
      )
        return;
      const index = makeIndex(snapshot.raw, snapshot.stamp, uses, tick);
      await writeIndex(index);
      snapshot.index = index;
    },
    limitBytes: () => readDocumentCacheLimitMiB(prefs) * MIB,
    // Includes space for a complete access index, so hit-only touches never
    // need to evict vectors or rewrite the potentially large vector file.
    retentionOverhead: (count) => 4096 + count * 48,
    async clear() {
      invalidateEmbeddingStatus(prefs);
      lifecycle++;
      current = undefined;
      await remove(path);
      await remove(usagePath);
    },
    async statistics() {
      const dataStat = await stat(path),
        indexStat = await stat(usagePath),
        index = await readIndex();
      let base: LocalCacheStatistics;
      if (!(await files.exists(path)))
        base = {
          present: false,
          bytes: 0,
          vectors: 0,
          state: "empty",
          compatibility: "missing",
        };
      else if (index && validSummary(index) && sameStamp(dataStat, index.stamp))
        base = { ...index.summary, bytes: dataStat!.size };
      else if (dataStat && dataStat.size > 32 * MIB)
        base = {
          present: true,
          bytes: dataStat.size,
          vectors: null,
          state: "stored",
          compatibility: "unknown",
        };
      else base = await inspect();
      const managementBytes = !(await files.exists(usagePath))
        ? 0
        : (indexStat?.size ?? null);
      return {
        ...base,
        dataBytes: base.bytes,
        managementBytes,
        bytes:
          base.bytes === null || managementBytes === null
            ? null
            : base.bytes + managementBytes,
      };
    },
  };
}
