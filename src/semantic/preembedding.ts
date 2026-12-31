import { PREF_PREFIX, type Preferences } from "../llm/settings.ts";
import type { DocumentCache } from "./document-cache.ts";
import type { SemanticSettings } from "./settings.ts";
import {
  recordedSources,
  type SourceSnapshot,
} from "../history/batch-selection.ts";
import { historyFingerprint } from "../history/records.ts";
import { validateCache, vocabularyKey, type EmbeddingCache } from "./cache.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";

export const EMBEDDING_INDEX = PREF_PREFIX + "embeddingStatusV1";
export const EMBEDDING_JOB = PREF_PREFIX + "embeddingJobV1";
export const EMBEDDING_EPOCH = PREF_PREFIX + "embeddingCacheEpoch";
export interface EmbeddedPublication {
  id: number;
  libraryID: number;
  key: string;
  dateModified?: string;
  sourceFingerprint?: string;
  metadataFingerprint?: string;
  vocabularyFingerprint?: string;
  sourceIDs?: number[];
  sourceSnapshot?: SourceSnapshot;
  configuration: string;
  epoch: string;
}
export async function cachedVocabularyFingerprint(
  cache: EmbeddingCache,
  settings: SemanticSettings,
  engine: VocabularyEngine,
): Promise<string | undefined> {
  try {
    const raw = (await cache.read()) as {
      dimensions: number;
      responseModel?: string;
      compatibility?: unknown;
    };
    validateCache(
      raw,
      vocabularyKey(engine.vocabulary, settings),
      engine.vocabulary.terms.map((t) => t.id),
      raw.dimensions,
      raw.responseModel,
    );
    return historyFingerprint([
      vocabularyKey(engine.vocabulary, settings),
      raw.dimensions,
      raw.responseModel,
      raw.compatibility,
    ]);
  } catch {
    return undefined;
  }
}
export function embeddingConfiguration(
  settings: SemanticSettings,
  vocabulary: unknown,
) {
  return historyFingerprint([
    settings.apiBaseURL,
    settings.modelIdentifier,
    settings.instructionMode,
    settings.queryInstruction,
    vocabulary,
  ]);
}
export function embeddingEpoch(prefs?: Preferences): string {
  return String(prefs?.get(EMBEDDING_EPOCH, true) ?? "initial");
}
export function invalidateEmbeddingStatus(prefs?: Preferences) {
  prefs?.set?.(EMBEDDING_EPOCH, `${Date.now()}-${Math.random()}`, true);
}
export function embeddedPublications(
  prefs?: Preferences,
): EmbeddedPublication[] {
  try {
    const value = JSON.parse(
      String(prefs?.get(EMBEDDING_INDEX, true) ?? "null"),
    );
    const epoch = embeddingEpoch(prefs);
    return value?.version === 1 && Array.isArray(value.rows)
      ? value.rows.filter(
          (r: EmbeddedPublication) =>
            r &&
            typeof r.key === "string" &&
            Number.isSafeInteger(r.id) &&
            Number.isSafeInteger(r.libraryID) &&
            ((Array.isArray(r.sourceSnapshot?.attachmentKeys) &&
              r.sourceSnapshot.attachmentKeys.every(
                (key) => typeof key === "string" && !!key,
              ) &&
              (r.sourceSnapshot.availableKeys === undefined ||
                (Array.isArray(r.sourceSnapshot.availableKeys) &&
                  r.sourceSnapshot.availableKeys.every(
                    (key) => typeof key === "string",
                  )))) ||
              (Array.isArray(r.sourceIDs) &&
                r.sourceIDs.every(Number.isSafeInteger) &&
                typeof r.sourceFingerprint === "string")) &&
            typeof r.configuration === "string" &&
            typeof r.metadataFingerprint === "string" &&
            r.epoch === epoch,
        )
      : [];
  } catch {
    return [];
  }
}
/** Old complete rows required at least one processed file. A lone inventory
 * ID therefore identifies that file. Multiple IDs can include unused files. */
export function migrateEmbeddingSource(
  row: EmbeddedPublication,
  attachment: (id: number) => { libraryID: number; key: string } | undefined,
): EmbeddedPublication {
  if (row.sourceSnapshot || row.sourceIDs?.length !== 1) return row;
  const original = attachment(row.sourceIDs[0]!);
  return original?.libraryID === row.libraryID
    ? { ...row, sourceSnapshot: recordedSources([original.key]) }
    : row;
}
type CacheRows = { key: string; entries: { input: string }[] };
/** Bulk preparation must never evict previously prepared compatible inputs.
 * Refuse the bounded write rather than claiming durable coverage from RAM. */
export function retainedDocumentCache(
  cache: DocumentCache,
  required: readonly string[],
  regenerate = false,
): DocumentCache {
  let previous: CacheRows | undefined;
  return {
    ...cache,
    async read() {
      previous = (await cache.read()) as CacheRows | undefined;
      return regenerate && previous?.entries
        ? {
            ...previous,
            entries: previous.entries.filter(
              (e) => !required.includes(e.input),
            ),
          }
        : previous;
    },
    async write(value) {
      const next = value as CacheRows;
      const inputs = new Set(next.entries.map((e) => e.input));
      if (
        required.some((input) => !inputs.has(input)) ||
        (previous?.key === next.key &&
          previous.entries.some((e) => !inputs.has(e.input)))
      )
        throw new Error(
          "Insufficient document cache capacity; increase the cache limit before bulk embedding. Existing vectors were preserved.",
        );
      await cache.write(value);
    },
  };
}
