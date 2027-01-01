import { workSlices } from "../cooperative.ts";
import {
  DEFAULT_DOCUMENT_CACHE_LIMIT_MIB,
  MIB,
  utf8Bytes,
  type LocalCacheStatistics,
} from "./cache-management.ts";
import {
  EmbeddingClient,
  validateUnitVector,
  type EmbeddingCompatibility,
} from "./client.ts";
import { Cancellation } from "../llm/client.ts";

export interface DocumentCache {
  read(): Promise<unknown>;
  write(value: unknown): Promise<void>;
  limitBytes?(): number;
  clear?(): Promise<void>;
  statistics?(): Promise<LocalCacheStatistics>;
  /** Persists usage metadata without rewriting vectors on a complete hit. */
  touch?(inputs: readonly string[]): Promise<void>;
  retentionOverhead?(entries: number): number;
}
interface Entry {
  input: string;
  vector: number[];
  lastUsed?: number;
}
interface Saved {
  version: 1;
  key: string;
  dimensions: number;
  responseModel?: string;
  entries: Entry[];
  compatibility?: Entry;
}
export interface DocumentCacheMetrics {
  status: "hit" | "partial" | "miss";
  reused: number;
  embedded: number;
  compatibilityRequests: number;
  requestsAvoided: number;
  lookupMs: number;
  embeddingMs: number;
  reason?: string;
  writeFailed?: boolean;
}
export interface DocumentCompatibility {
  dimensions: number;
  responseModel?: string;
  compatibility: EmbeddingCompatibility;
}
// Used only when missing vectors/compatibility metadata require a live model.
export const DOCUMENT_COMPATIBILITY_INPUT =
  "History Auto-Tagger synthetic embedding compatibility probe v1.";
/** Complete valid hits are local; misses verify live compatibility before reuse. */
export async function documentVectors(
  client: EmbeddingClient,
  cache: DocumentCache,
  inputs: string[],
  cancel: Cancellation,
  maxBytes = cache.limitBytes?.() ?? DEFAULT_DOCUMENT_CACHE_LIMIT_MIB * MIB,
  options: {
    allowOffline?: (
      metadata: DocumentCompatibility,
    ) => boolean | Promise<boolean>;
  } = {},
) {
  const start = Date.now();
  const checkpoint = workSlices(cancel);
  const key = JSON.stringify({
    version: 1,
    preprocessing: "exact-passage-text-v1",
    base: client.settings.apiBaseURL,
    model: client.settings.modelIdentifier,
    mode: client.settings.instructionMode,
    instruction: client.settings.queryInstruction,
  });
  const metrics: DocumentCacheMetrics = {
    status: "miss",
    reused: 0,
    embedded: 0,
    compatibilityRequests: 0,
    requestsAvoided: 0,
    lookupMs: 0,
    embeddingMs: 0,
  };
  let saved: Saved | undefined;
  try {
    const raw = (await cache.read()) as Saved | undefined;
    if (raw) {
      if (
        raw.version !== 1 ||
        raw.key !== key ||
        !Array.isArray(raw.entries) ||
        !raw.entries.length ||
        !Number.isSafeInteger(raw.dimensions) ||
        raw.dimensions < 1 ||
        raw.dimensions > 16384 ||
        (raw.responseModel !== undefined &&
          (typeof raw.responseModel !== "string" ||
            !raw.responseModel ||
            raw.responseModel.length > 500 ||
            /[\p{Cc}]/u.test(raw.responseModel)))
      )
        throw new Error("Cache format or embedding configuration changed.");
      for (const e of raw.entries) {
        if (typeof e.input !== "string" || !e.input.trim())
          throw new Error("Invalid cached input.");
        const pause = checkpoint();
        if (pause) await pause;
        validateUnitVector(e.vector, raw.dimensions);
      }
      if (raw.compatibility) {
        if (raw.compatibility.input !== DOCUMENT_COMPATIBILITY_INPUT)
          throw new Error("Cache compatibility input changed.");
        validateUnitVector(raw.compatibility.vector, raw.dimensions);
      }
      saved = raw;
    }
  } catch {
    cancel.check();
    metrics.reason =
      "Document cache unreadable, corrupt, outdated or configuration changed.";
  }
  // Evaluate both caches (through allowOffline) before making any server call.
  const local = new Map((saved?.entries ?? []).map((e) => [e.input, e.vector]));
  if (
    saved?.compatibility &&
    inputs.every((input) => local.has(input)) &&
    (!options.allowOffline ||
      (await options.allowOffline({
        dimensions: saved.dimensions,
        responseModel: saved.responseModel,
        compatibility: saved.compatibility,
      })))
  ) {
    cancel.check();
    client.dimensions = saved.dimensions;
    client.responseModel = saved.responseModel;
    client.compatibility = saved.compatibility;
    try {
      if (cache.touch) await cache.touch(inputs);
      else
        await cache.write({
          ...saved,
          entries: recentlyUsed(saved.entries, new Set(inputs)),
        });
    } catch {
      metrics.writeFailed = true;
    }
    Object.assign(metrics, {
      status: "hit",
      reused: inputs.length,
      requestsAvoided: embeddingRequestCount(inputs),
      lookupMs: Date.now() - start,
    });
    return {
      vectors: inputs.map((input) => local.get(input)!),
      metrics,
      outcomes: new Map(inputs.map((input) => [input, "reused" as const])),
    };
  }
  metrics.lookupMs = Date.now() - start;
  const embeddingStart = Date.now();
  const requestsBefore = client.metrics.requests;
  // Old v1 caches used a publication passage as their anchor. Validate it once,
  // then save the synthetic anchor alongside the existing vectors (no cold rebuild).
  const reference = saved?.compatibility ?? saved?.entries[0];
  let compatibility: Entry | undefined;
  let legacyAnchor: Entry | undefined;
  if (reference) {
    const [anchor] = await client.embed([reference.input], cancel);
    metrics.compatibilityRequests++;
    if (reference.input === DOCUMENT_COMPATIBILITY_INPUT)
      compatibility = { input: DOCUMENT_COMPATIBILITY_INPUT, vector: anchor! };
    else legacyAnchor = { input: reference.input, vector: anchor! };
    if (
      saved!.dimensions !== client.dimensions ||
      saved!.responseModel !== client.responseModel ||
      reference.vector.some((v, i) => Math.abs(v - anchor![i]!) > 0.000001)
    ) {
      saved = undefined;
      metrics.reason =
        "Server model fingerprint, dimensions or anchor vector changed.";
    }
  }
  const entries = new Map(
    (saved?.entries ?? []).map((e) => [e.input, e.vector]),
  );
  if (legacyAnchor) entries.set(legacyAnchor.input, legacyAnchor.vector);
  const missing = [...new Set(inputs.filter((input) => !entries.has(input)))];
  const needProbe = !compatibility;
  const vectors = await client.embed(
    [...(needProbe ? [DOCUMENT_COMPATIBILITY_INPUT] : []), ...missing],
    cancel,
  );
  if (needProbe) {
    compatibility = {
      input: DOCUMENT_COMPATIBILITY_INPUT,
      vector: vectors.shift()!,
    };
    metrics.compatibilityRequests++;
  }
  missing.forEach((input, i) => entries.set(input, vectors[i]!));
  metrics.embedded =
    missing.length +
    (legacyAnchor && inputs.includes(legacyAnchor.input) ? 1 : 0);
  const reusable = new Set(saved?.entries.map((e) => e.input));
  metrics.reused = inputs.filter(
    (input) => input !== legacyAnchor?.input && reusable.has(input),
  ).length;
  metrics.status =
    saved && !missing.length ? "hit" : metrics.reused ? "partial" : "miss";
  // Compare with the unchanged client batching policy.
  metrics.requestsAvoided = Math.max(
    0,
    embeddingRequestCount(inputs) - (client.metrics.requests - requestsBefore),
  );
  metrics.embeddingMs = Date.now() - embeddingStart;
  cancel.check();
  client.compatibility = compatibility;
  const result = inputs.map((input) => entries.get(input)!);
  // Preserve real LRU order across restarts. Old caches migrate using their
  // existing insertion order; corrupt/missing usage metadata never rejects vectors.
  const previous = new Map(
    saved?.entries.map((entry, index) => [
      entry.input,
      validUse(entry.lastUsed, index + 1),
    ]),
  );
  const touched = new Set(inputs);
  const tick = nextUse([...previous.values()]);
  const candidates: Entry[] = [...entries].map(([input, vector], index) => ({
    input,
    vector,
    lastUsed: touched.has(input) ? tick : (previous.get(input) ?? index + 1),
  }));
  candidates.sort((a, b) => b.lastUsed! - a.lastUsed!);
  const header = {
    version: 1,
    key,
    dimensions: client.dimensions,
    responseModel: client.responseModel,
    compatibility,
    entries: [],
  };
  const bounded: Entry[] = [];
  let bytes = utf8Bytes(JSON.stringify(header));
  for (const entry of candidates) {
    const pause = checkpoint();
    if (pause) await pause;
    const size = utf8Bytes(JSON.stringify(entry)) + (bounded.length ? 1 : 0);
    const overhead = cache.retentionOverhead?.(bounded.length + 1) ?? 0;
    if (bytes + size + overhead > maxBytes) continue;
    bounded.push(entry);
    bytes += size;
  }
  try {
    await cache.write({
      version: 1,
      key,
      dimensions: client.dimensions,
      responseModel: client.responseModel,
      compatibility,
      entries: bounded,
    });
  } catch {
    metrics.writeFailed = true;
  }
  const newlyEmbedded = new Set(missing);
  if (legacyAnchor) newlyEmbedded.add(legacyAnchor.input);
  return {
    vectors: result,
    metrics,
    outcomes: new Map(
      inputs.map((input) => [
        input,
        newlyEmbedded.has(input) ? ("embedded" as const) : ("reused" as const),
      ]),
    ),
  };
}

function embeddingRequestCount(inputs: readonly string[]) {
  let requests = 0,
    count = 0,
    chars = 0;
  for (const input of inputs) {
    if (!count || count >= 32 || chars + input.length > 24000) {
      requests++;
      count = 0;
      chars = 0;
    }
    count++;
    chars += input.length;
  }
  return requests;
}

function validUse(value: unknown, fallback: number): number {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value < Number.MAX_SAFE_INTEGER
    ? value
    : fallback;
}
function nextUse(previous: number[]): number {
  return Math.min(
    Number.MAX_SAFE_INTEGER - 1,
    previous.reduce((maximum, value) => Math.max(maximum, value), Date.now()) +
      1,
  );
}
function recentlyUsed(entries: Entry[], inputs: ReadonlySet<string>): Entry[] {
  const uses = entries.map((entry, index) =>
    validUse(entry.lastUsed, index + 1),
  );
  const tick = nextUse(uses);
  return entries.map((entry, index) => ({
    ...entry,
    lastUsed: inputs.has(entry.input) ? tick : uses[index],
  }));
}
