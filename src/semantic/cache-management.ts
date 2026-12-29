import { PREF_PREFIX, type Preferences } from "../llm/settings.ts";

export const DOCUMENT_CACHE_LIMIT_KEY = PREF_PREFIX + "documentCacheLimitMiB";
export const DEFAULT_DOCUMENT_CACHE_LIMIT_MIB = 32;
export const DOCUMENT_CACHE_PRESETS_MIB = [
  256, 512, 1024, 2048, 4096, 8192,
] as const;
export const MAX_DOCUMENT_CACHE_LIMIT_MIB = Math.floor(
  Number.MAX_SAFE_INTEGER / (1024 * 1024),
);
export const MIB = 1024 * 1024;
export interface LocalCacheStatistics {
  present: boolean;
  bytes: number | null;
  dataBytes?: number | null;
  managementBytes?: number | null;
  vectors: number | null;
  dimensions?: number;
  model?: string;
  compatibility: "recorded" | "missing" | "unknown";
  state: "empty" | "stored" | "unreadable";
}
export function validateDocumentCacheLimitMiB(value: number): number {
  if (
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > MAX_DOCUMENT_CACHE_LIMIT_MIB
  )
    throw new Error(
      `Enter a whole-number cache limit from 1 to ${MAX_DOCUMENT_CACHE_LIMIT_MIB} MiB.`,
    );
  return value;
}
export function readDocumentCacheLimitMiB(prefs?: Preferences): number {
  let value: unknown;
  try {
    value = prefs?.get(DOCUMENT_CACHE_LIMIT_KEY, true);
  } catch {
    return DEFAULT_DOCUMENT_CACHE_LIMIT_MIB;
  }
  if (value === undefined || value === null || value === "")
    return DEFAULT_DOCUMENT_CACHE_LIMIT_MIB;
  if (typeof value !== "number" && typeof value !== "string")
    return DEFAULT_DOCUMENT_CACHE_LIMIT_MIB;
  try {
    return validateDocumentCacheLimitMiB(Number(value));
  } catch {
    return DEFAULT_DOCUMENT_CACHE_LIMIT_MIB;
  }
}
export function saveDocumentCacheLimitMiB(prefs: Preferences, value: number) {
  const valid = validateDocumentCacheLimitMiB(value);
  if (!prefs.set) throw new Error("Cache settings cannot be saved.");
  prefs.set(DOCUMENT_CACHE_LIMIT_KEY, valid, true);
}
export function cacheSizeLabel(bytes: number | null): string {
  if (bytes === null) return "Size unavailable";
  if (bytes >= 1024 * MIB) return `${(bytes / (1024 * MIB)).toFixed(2)} GiB`;
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < MIB) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / MIB).toFixed(1)} MiB`;
}
export function cacheStatisticsLabel(stats?: LocalCacheStatistics): string {
  if (!stats) return "Local cache information unavailable.";
  return `${stats.state === "unreadable" ? "Unreadable" : stats.state === "empty" ? "Empty" : "Stored locally"} · ${cacheSizeLabel(stats.bytes)}${stats.vectors === null ? " · Vector count unavailable" : ` · ${stats.vectors.toLocaleString()} saved vectors`}`;
}

/** Byte-exact JSON storage accounting without allocating a second encoded copy. */
export function utf8Bytes(text: string): number {
  let bytes = 0;
  for (const character of text) {
    const code = character.codePointAt(0)!;
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }
  return bytes;
}
export function cacheCapacity(
  bytes: number | null | undefined,
  limitMiB: number,
) {
  const limitBytes = validateDocumentCacheLimitMiB(limitMiB) * MIB;
  return {
    limitBytes,
    percentage:
      bytes === null || bytes === undefined ? null : (bytes / limitBytes) * 100,
  };
}
export function combinedCacheBytes(
  documents?: LocalCacheStatistics,
  vocabulary?: LocalCacheStatistics,
): number | null {
  return !documents ||
    !vocabulary ||
    documents.bytes === null ||
    vocabulary.bytes === null
    ? null
    : documents.bytes + vocabulary.bytes;
}
export function capacityLabel(
  documents: LocalCacheStatistics | undefined,
  limitMiB: number,
): string {
  const { percentage } = cacheCapacity(documents?.bytes, limitMiB);
  return `${cacheSizeLabel(documents?.bytes ?? null)} of ${cacheSizeLabel(limitMiB * MIB)}${percentage === null ? " · Usage percentage unavailable" : ` · ${percentage.toFixed(1)}% used`}`;
}
