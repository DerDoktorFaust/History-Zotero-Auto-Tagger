import { runWork, yieldToHost } from "../cooperative.ts";
import type { AttachmentEmbeddingDiagnostics } from "../document/types.ts";
import {
  documentVectors,
  DOCUMENT_COMPATIBILITY_INPUT,
  type DocumentCache,
  type DocumentCacheMetrics,
} from "./document-cache.ts";
import type { SemanticExpansion } from "../classification/admission.ts";
import { Cancellation } from "../llm/client.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import type { Passage } from "../classification/evidence.ts";
import { EmbeddingClient, EmbeddingError } from "./client.ts";
import {
  vocabularyKey,
  termInput,
  validateCacheWork,
  additiveVocabularyCache,
  type EmbeddingCache,
  type VocabularyVectors,
} from "./cache.ts";
import { rankSemanticWork, type SemanticMatches } from "./retrieval.ts";

export interface SemanticDiagnostics {
  documentCache?: DocumentCacheMetrics;
  attachments?: AttachmentEmbeddingDiagnostics[];
  enabled: boolean;
  status: "disabled" | "success" | "fallback";
  model?: string;
  dimensions?: number;
  responseModel?: string;
  cache: "unused" | "hit" | "miss" | "invalidated" | "rebuilt";
  cacheReason?: string;
  requests: number;
  inputs: number;
  requestMs: number;
  totalMs: number;
  passageCount: number;
  failureStage?: string;
  error?: string;
  cacheWriteFailed?: boolean;
}
export interface SemanticResult {
  matches: SemanticMatches;
  diagnostics: SemanticDiagnostics;
  expansion?: SemanticExpansion;
}
export interface SemanticRetrieval {
  prepare(
    engine: VocabularyEngine,
    passages: readonly Passage[],
    cancel: Cancellation,
    progress?: (text: string) => void,
  ): Promise<SemanticResult>;
}
export const disabledSemantic = (): SemanticDiagnostics => ({
  enabled: false,
  status: "disabled",
  cache: "unused",
  requests: 0,
  inputs: 0,
  requestMs: 0,
  totalMs: 0,
  passageCount: 0,
});

export class SemanticService implements SemanticRetrieval {
  constructor(
    private readonly client: EmbeddingClient,
    private readonly cache: EmbeddingCache,
    private readonly documents?: DocumentCache,
  ) {}
  private async vocabulary(
    engine: VocabularyEngine,
    cancel: Cancellation,
    info: SemanticDiagnostics,
    force: boolean,
    progress: (text: string) => void,
    prior?: { saved: unknown },
  ): Promise<VocabularyVectors> {
    const ids = engine.vocabulary.terms.map((t) => t.id),
      key = vocabularyKey(engine.vocabulary, this.client.settings);
    let saved: unknown;
    let retained: Map<string, number[]> | undefined;
    try {
      saved = prior ? prior.saved : await this.cache.read();
    } catch {
      info.cacheReason = "Vocabulary cache could not be read.";
    }
    cancel.check();
    if (saved && !force) {
      try {
        const hit = await runWork(
          validateCacheWork(
            saved,
            key,
            ids,
            this.client.dimensions!,
            this.client.responseModel,
            this.client.compatibility,
          ),
          cancel,
        );
        info.cache = "hit";
        return hit;
      } catch (error) {
        cancel.check();
        info.cache = "invalidated";
        info.cacheReason =
          error instanceof EmbeddingError
            ? error.message
            : "Vocabulary cache is incompatible.";
      }
    } else {
      info.cache = force ? "rebuilt" : "miss";
    }
    if (saved && !force)
      retained = additiveVocabularyCache(
        saved,
        key,
        this.client.dimensions!,
        this.client.responseModel,
        this.client.compatibility,
      );
    if (retained) {
      info.cache = "rebuilt";
      info.cacheReason = `Additive vocabulary extension: reused ${retained.size} unchanged term vectors; embedding ${ids.length - retained.size} additions.`;
    }
    progress("Building local vocabulary embedding cache…");
    const missing = engine.vocabulary.terms.filter((t) => !retained?.has(t.id));
    const embedded = await this.client.embed(
      missing.map((t) => termInput(t, this.client.settings)),
      cancel,
    );
    const byId = new Map(missing.map((t, i) => [t.id, embedded[i]!]));
    const vectors = ids.map((id) => retained?.get(id) ?? byId.get(id)!);
    const entry: VocabularyVectors = {
      version: 1,
      key,
      ids,
      vectors,
      dimensions: this.client.dimensions!,
      ...(this.client.compatibility
        ? { compatibility: this.client.compatibility }
        : {}),
      ...(this.client.responseModel
        ? { responseModel: this.client.responseModel }
        : {}),
    };
    cancel.check();
    try {
      await this.cache.write(entry);
    } catch {
      info.cacheWriteFailed = true;
    }
    return entry;
  }
  async prepare(
    engine: VocabularyEngine,
    passages: readonly Passage[],
    cancel: Cancellation,
    progress: (text: string) => void = () => {},
  ): Promise<SemanticResult> {
    const start = Date.now(),
      info: SemanticDiagnostics = {
        ...disabledSemantic(),
        enabled: true,
        status: "fallback",
        model: this.client.settings.modelIdentifier,
      };
    let inputOutcomes: Map<string, "reused" | "embedded"> | undefined;
    let matches: SemanticMatches = new Map(),
      stage = "document embeddings";
    try {
      const eligible = passages.filter(
        (p) =>
          p.source?.retrievalEligible !== false &&
          ["title", "abstract", "body"].includes(p.kind),
      );
      if (!eligible.length)
        throw new EmbeddingError(
          "No substantive source passages are available for semantic retrieval.",
        );
      info.passageCount = eligible.length;
      progress("Checking local semantic embedding caches…");
      await yieldToHost(cancel);
      const inputs = eligible.map((p) => p.text);
      let savedVocabulary: unknown;
      let localVocabulary: VocabularyVectors | undefined;
      if (this.documents) {
        try {
          savedVocabulary = await this.cache.read();
        } catch {
          /* A miss requires live retrieval. */
        }
      }
      const cached = this.documents
        ? await documentVectors(
            this.client,
            this.documents,
            inputs,
            cancel,
            undefined,
            {
              allowOffline: async (metadata) => {
                try {
                  localVocabulary = await runWork(
                    validateCacheWork(
                      savedVocabulary,
                      vocabularyKey(engine.vocabulary, this.client.settings),
                      engine.vocabulary.terms.map((t) => t.id),
                      metadata.dimensions,
                      metadata.responseModel,
                      metadata.compatibility,
                    ),
                    cancel,
                  );
                  return true;
                } catch {
                  cancel.check();
                  return false;
                }
              },
            },
          )
        : undefined;
      if (cached) info.documentCache = cached.metrics;
      const vectors =
        cached?.vectors ?? (await this.client.embed(inputs, cancel));
      inputOutcomes =
        cached?.outcomes ??
        new Map(inputs.map((input) => [input, "embedded" as const]));
      stage = "vocabulary embeddings/cache";
      if (localVocabulary) info.cache = "hit";
      const vocabulary =
        localVocabulary ??
        (await this.vocabulary(
          engine,
          cancel,
          info,
          false,
          progress,
          // Retry an unreadable cache through the normal failure path.
          savedVocabulary === undefined
            ? undefined
            : { saved: savedVocabulary },
        ));
      cancel.check();
      stage = "semantic ranking";
      progress("Ranking vocabulary against individual source passages…");
      await yieldToHost(cancel);
      matches = await runWork(
        rankSemanticWork(vocabulary.ids, vocabulary.vectors, eligible, vectors),
        cancel,
      );
      info.status = "success";
    } catch (error) {
      cancel.check();
      info.failureStage = stage;
      info.error =
        error instanceof EmbeddingError
          ? error.message
          : "Embedding processing failed; no semantic results were used.";
      if (this.documents)
        info.error +=
          " Required embeddings or compatible local cache metadata are missing; semantic retrieval fell back to lexical retrieval.";
    }
    const sourceGroups = new Map<string, Passage[]>();
    for (const p of passages.filter(
      (p) =>
        p.source &&
        p.source.retrievalEligible !== false &&
        ["title", "abstract", "body"].includes(p.kind),
    )) {
      const key = `${p.source!.libraryID}:${p.source!.key}`;
      let rows = sourceGroups.get(key);
      if (!rows) sourceGroups.set(key, (rows = []));
      rows.push(p);
    }
    if (sourceGroups.size)
      info.attachments = [
        ...sourceGroups.values(),
      ].map<AttachmentEmbeddingDiagnostics>((rows) => {
        const reused = rows.filter(
          (p) => inputOutcomes?.get(p.text) === "reused",
        ).length;
        const embedded = rows.filter(
          (p) => inputOutcomes?.get(p.text) === "embedded",
        ).length;
        return {
          libraryID: rows[0]!.source!.libraryID,
          key: rows[0]!.source!.key,
          passages: rows.length,
          reused,
          embedded,
          status: !inputOutcomes
            ? "unavailable"
            : reused === rows.length
              ? "hit"
              : reused
                ? "partial"
                : "miss",
        };
      });
    Object.assign(info, {
      dimensions: this.client.dimensions,
      responseModel: this.client.responseModel,
      requests: this.client.metrics.requests,
      inputs: this.client.metrics.inputs,
      requestMs: this.client.metrics.ms,
      totalMs: Date.now() - start,
    });
    return {
      matches,
      diagnostics: info,
      expansion: this.client.settings.expansion,
    };
  }
  async rebuild(
    engine: VocabularyEngine,
    cancel: Cancellation,
    progress: (text: string) => void = () => {},
  ): Promise<SemanticDiagnostics> {
    const start = Date.now(),
      info: SemanticDiagnostics = {
        ...disabledSemantic(),
        enabled: true,
        status: "success",
        model: this.client.settings.modelIdentifier,
      };
    const [compatibility] = await this.client.embed(
      [DOCUMENT_COMPATIBILITY_INPUT],
      cancel,
    );
    this.client.compatibility = {
      input: DOCUMENT_COMPATIBILITY_INPUT,
      vector: compatibility!,
    };
    await this.vocabulary(engine, cancel, info, true, progress);
    if (info.cacheWriteFailed)
      throw new EmbeddingError(
        "Vocabulary vectors were generated but could not be saved. Check profile storage permissions.",
      );
    return {
      ...info,
      dimensions: this.client.dimensions,
      responseModel: this.client.responseModel,
      requests: this.client.metrics.requests,
      inputs: this.client.metrics.inputs,
      requestMs: this.client.metrics.ms,
      totalMs: Date.now() - start,
    };
  }
}
