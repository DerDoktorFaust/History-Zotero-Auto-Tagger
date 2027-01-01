import { finishWork } from "../cooperative.ts";
import type { LocalCacheStatistics } from "./cache-management.ts";
import type { Vocabulary } from "../vocabulary/types.ts";
import type { SemanticSettings } from "./settings.ts";
import {
  validateUnitVector,
  EmbeddingError,
  type EmbeddingCompatibility,
} from "./client.ts";

export const EMBEDDING_FORMAT = "history-vocabulary-query-v1";
export function termInput(
  term: Vocabulary["terms"][number],
  settings: SemanticSettings,
): string {
  const content = `${term.label}\n${term.definition}\n${term.scope_note}\nAliases: ${term.aliases.join("; ")}`;
  return settings.instructionMode === "query"
    ? `Instruct: ${settings.queryInstruction}\nQuery: ${content}`
    : content;
}
export function vocabularyKey(
  vocabulary: Vocabulary,
  settings: SemanticSettings,
): string {
  // Exact content identity avoids lossy fingerprints and needs no crypto API in
  // Zotero's privileged bootstrap. Only vocabulary data, never credentials.
  return JSON.stringify({
    format: EMBEDDING_FORMAT,
    base: settings.apiBaseURL,
    model: settings.modelIdentifier,
    mode: settings.instructionMode,
    instruction: settings.queryInstruction,
    terms: vocabulary.terms.map((t) => [t.id, t.facet, termInput(t, settings)]),
  });
}
export interface VocabularyVectors {
  version: 1;
  key: string;
  dimensions: number;
  responseModel?: string;
  compatibility?: EmbeddingCompatibility;
  ids: string[];
  vectors: number[][];
}
export interface EmbeddingCache {
  read(): Promise<unknown>;
  write(value: VocabularyVectors): Promise<void>;
  clear?(): Promise<void>;
  statistics?(): Promise<LocalCacheStatistics>;
}
export function validateCache(
  raw: unknown,
  key: string,
  ids: string[],
  dimensions: number,
  responseModel?: string,
  compatibility?: EmbeddingCompatibility,
): VocabularyVectors {
  return finishWork(
    validateCacheWork(raw, key, ids, dimensions, responseModel, compatibility),
  );
}

export function* validateCacheWork(
  raw: unknown,
  key: string,
  ids: string[],
  dimensions: number,
  responseModel?: string,
  compatibility?: EmbeddingCompatibility,
): Generator<void, VocabularyVectors> {
  const c = raw as VocabularyVectors | null;
  if (
    !Number.isSafeInteger(dimensions) ||
    dimensions < 1 ||
    dimensions > 16384 ||
    !c ||
    c.version !== 1 ||
    c.key !== key ||
    c.dimensions !== dimensions ||
    c.responseModel !== responseModel ||
    !Array.isArray(c.ids) ||
    c.ids.length !== ids.length ||
    !c.ids.every((id, i) => id === ids[i]) ||
    !Array.isArray(c.vectors) ||
    c.vectors.length !== ids.length
  )
    throw new EmbeddingError(
      "Cache identity, format, vocabulary, model or dimensions changed.",
    );
  for (const vector of c.vectors) {
    yield;
    validateUnitVector(vector, dimensions);
  }
  if (compatibility) {
    if (!c.compatibility || c.compatibility.input !== compatibility.input)
      throw new EmbeddingError(
        "Vocabulary cache compatibility metadata is missing or changed.",
      );
    validateUnitVector(c.compatibility.vector, dimensions);
    if (
      c.compatibility.vector.some(
        (v, i) => Math.abs(v - compatibility.vector[i]!) > 0.000001,
      )
    )
      throw new EmbeddingError(
        "Vocabulary and document cache model fingerprints differ.",
      );
  }
  return c;
}
export function memoryCache(): EmbeddingCache {
  let value: unknown;
  return {
    read: async () => value,
    write: async (next) => {
      value = next;
    },
  };
}

/** Reuse only a strict additive vocabulary extension after the existing live
 * model/anchor check. Changed/removed terms, malformed keys and configuration
 * changes fall back to the established complete rebuild. */
export function additiveVocabularyCache(
  raw: unknown,
  key: string,
  dimensions: number,
  responseModel: string | undefined,
  compatibility: EmbeddingCompatibility | undefined,
): Map<string, number[]> | undefined {
  try {
    const saved = raw as VocabularyVectors;
    if (!saved || !compatibility) return;
    const previous = JSON.parse(saved.key);
    const current = JSON.parse(key);
    if (
      !Array.isArray(previous.terms) ||
      !Array.isArray(current.terms) ||
      previous.terms.length >= current.terms.length ||
      JSON.stringify({ ...previous, terms: current.terms }) !== key
    )
      return;
    const rows = previous.terms as unknown[];
    if (
      !rows.length ||
      !rows.every(
        (row, i) =>
          Array.isArray(row) &&
          row.length === 3 &&
          row.every((v) => typeof v === "string") &&
          row[0] === saved.ids?.[i],
      )
    )
      return;
    const ids = rows.map((row) => (row as string[])[0]!);
    if (new Set(ids).size !== ids.length) return;
    const next = new Map(
      (current.terms as string[][]).map((row) => [row[0], JSON.stringify(row)]),
    );
    if (!rows.every((row, i) => next.get(ids[i]) === JSON.stringify(row)))
      return;
    const hit = validateCache(
      saved,
      saved.key,
      ids,
      dimensions,
      responseModel,
      compatibility,
    );
    return new Map(hit.ids.map((id, i) => [id, hit.vectors[i]!]));
  } catch {
    return;
  }
}
