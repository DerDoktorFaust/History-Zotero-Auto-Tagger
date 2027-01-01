import { Cancellation, record, type Transport } from "../llm/client.ts";
import { trustedBase } from "../llm/settings.ts";
import type { SemanticSettings } from "./settings.ts";

export class EmbeddingError extends Error {}
export interface EmbeddingMetrics {
  requests: number;
  inputs: number;
  ms: number;
}
export interface EmbeddingCompatibility {
  input: string;
  vector: number[];
}
function checkVector(
  raw: unknown,
  dimensions?: number,
): asserts raw is number[] {
  if (
    !Array.isArray(raw) ||
    !raw.length ||
    raw.length > 16384 ||
    (dimensions !== undefined && raw.length !== dimensions) ||
    !raw.every((n) => typeof n === "number" && Number.isFinite(n))
  )
    throw new EmbeddingError(
      "Embedding vector has invalid dimensions or non-finite numbers.",
    );
}
/** Cached vectors already have unit length. Check them without allocating
 * normalized copies that the caller would immediately discard. */
export function validateUnitVector(raw: unknown, dimensions: number): void {
  checkVector(raw, dimensions);
  if (Math.abs(Math.hypot(...raw) - 1) > 0.0001)
    throw new EmbeddingError("Cached vectors are not normalized.");
}

export function normalizeVector(raw: unknown, dimensions?: number): number[] {
  checkVector(raw, dimensions);
  const scale = Math.max(...raw.map(Math.abs));
  if (!scale) throw new EmbeddingError("Embedding vector has zero norm.");
  const scaled = raw.map((n) => n / scale),
    norm = Math.hypot(...scaled);
  return scaled.map((n) => n / norm);
}
export function validateEmbeddings(
  raw: unknown,
  count: number,
  dimensions?: number,
): { vectors: number[][]; model?: string } {
  const body = record(raw),
    data = body?.data;
  if (!Array.isArray(data) || data.length !== count)
    throw new EmbeddingError(
      "Embedding response cardinality does not match inputs.",
    );
  const rows = data.map(record),
    indices = rows.map((r) => r?.index);
  if (
    indices.some(
      (i) => !Number.isSafeInteger(i) || Number(i) < 0 || Number(i) >= count,
    ) ||
    new Set(indices).size !== count
  )
    throw new EmbeddingError(
      "Embedding response has missing, duplicate or invalid input indices.",
    );
  let width = dimensions;
  const vectors: number[][] = [];
  for (const row of rows) {
    const vector = normalizeVector(row?.embedding, width);
    width ??= vector.length;
    vectors[Number(row!.index)] = vector;
  }
  if (
    body?.model !== undefined &&
    (typeof body.model !== "string" ||
      !body.model ||
      body.model.length > 500 ||
      /[\p{Cc}]/u.test(body.model))
  )
    throw new EmbeddingError("Invalid embedding response model identifier.");
  return {
    vectors,
    ...(typeof body?.model === "string" ? { model: body.model } : {}),
  };
}
function checkHTTP(status: number) {
  // Server messages may echo credentials or source text. Never display them.
  if (status < 200 || status >= 300)
    throw new EmbeddingError(
      `Embedding endpoint returned HTTP ${Number.isInteger(status) ? status : "error"}. Check the saved embedding server, authentication and loaded model.`,
    );
}
export class EmbeddingClient {
  readonly metrics: EmbeddingMetrics = { requests: 0, inputs: 0, ms: 0 };
  dimensions?: number;
  responseModel?: string;
  compatibility?: EmbeddingCompatibility;
  private readonly base: string;
  private readonly started = Date.now();
  constructor(
    readonly settings: Readonly<SemanticSettings>,
    private readonly transport: Transport,
  ) {
    this.base = trustedBase(settings.apiBaseURL, settings.trustedEndpoint);
  }
  async models(cancel: Cancellation): Promise<string[]> {
    let r;
    try {
      r = await this.transport(
        "GET",
        this.base + "/models",
        null,
        15000,
        cancel,
      );
    } catch {
      cancel.check();
      throw new EmbeddingError(
        "Embedding model discovery failed. Check the independent embedding server.",
      );
    }
    cancel.check();
    checkHTTP(r.status);
    const data = record(r.body)?.data;
    if (!Array.isArray(data))
      throw new EmbeddingError(
        "Embedding model listing is unavailable; enter the identifier manually.",
      );
    return [
      ...new Set(
        data.flatMap((r) => {
          const id = record(r)?.id;
          return typeof id === "string" &&
            id.length <= 500 &&
            !/[\p{Cc}]/u.test(id)
            ? [id]
            : [];
        }),
      ),
    ];
  }
  async embed(
    inputs: readonly string[],
    cancel: Cancellation,
  ): Promise<number[][]> {
    const result: number[][] = [];
    for (let offset = 0; offset < inputs.length; ) {
      cancel.check();
      if (this.metrics.requests >= 512 || Date.now() - this.started > 600000)
        throw new EmbeddingError(
          "Embedding processing budget exhausted; lexical fallback is available.",
        );
      const batch: string[] = [];
      let chars = 0;
      while (offset < inputs.length && batch.length < 32) {
        const text = inputs[offset]!;
        if (typeof text !== "string" || !text.trim() || text.length > 16000)
          throw new EmbeddingError(
            "Embedding input is empty or exceeds the per-passage input limit.",
          );
        if (batch.length && chars + text.length > 24000) break;
        batch.push(text);
        chars += text.length;
        offset++;
      }
      const start = Date.now();
      this.metrics.requests++;
      let r;
      try {
        r = await this.transport(
          "POST",
          this.base + "/embeddings",
          {
            model: this.settings.modelIdentifier,
            input: batch,
            encoding_format: "float",
          },
          60000,
          cancel,
        );
      } catch {
        cancel.check();
        throw new EmbeddingError(
          "Embedding connection failed or timed out. Check the independent embedding server and its network settings.",
        );
      } finally {
        this.metrics.ms += Date.now() - start;
      }
      cancel.check();
      checkHTTP(r.status);
      const validated = validateEmbeddings(
        r.body,
        batch.length,
        this.dimensions,
      );
      if (
        this.responseModel !== undefined &&
        validated.model !== this.responseModel
      )
        throw new EmbeddingError(
          "Embedding model identity changed between requests; incompatible vectors were refused.",
        );
      if (
        this.metrics.requests > 1 &&
        this.responseModel === undefined &&
        validated.model !== undefined
      )
        throw new EmbeddingError(
          "Embedding model provenance changed between requests.",
        );
      this.dimensions ??= validated.vectors[0]!.length;
      this.responseModel = validated.model;
      this.metrics.inputs += batch.length;
      result.push(...validated.vectors);
    }
    return result;
  }
}
