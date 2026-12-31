import { trustedBase, type ModelSettings } from "./settings.ts";

export class Cancellation {
  private cancelled = false;
  private readonly listeners = new Set<() => void>();
  get stopped() {
    return this.cancelled;
  }
  cancel(): void {
    this.cancelled = true;
    for (const listener of this.listeners) listener();
    this.listeners.clear();
  }
  check(): void {
    if (this.stopped) throw new Error("Classification cancelled.");
  }
  listen(callback: () => void): () => void {
    if (this.stopped) callback();
    else this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }
}

export interface TransportResponse {
  status: number;
  body: unknown;
}
export type Transport = (
  method: "GET" | "POST",
  url: string,
  body: unknown,
  timeoutMs: number,
  cancel: Cancellation,
) => Promise<TransportResponse>;
export interface Message {
  role: "system" | "user";
  content: string;
}
export interface RequestMetrics {
  requests: number;
  llmMs: number;
  estimatedInputTokens: number;
  reportedInputTokens: number;
  reportedOutputTokens: number;
  requestsWithUsage: number;
  maximumEstimatedContext: number;
  reportedReasoningTokens?: number;
  truncatedResponses?: number;
}
export function estimatedTokens(text: string): number {
  // Conservative UTF-8 byte heuristic for multilingual prose and JSON.
  return Math.ceil(new TextEncoder().encode(text).length / 2.5);
}
export function estimateInput(
  messages: readonly Message[],
  schema?: Record<string, unknown>,
): number {
  return (
    estimatedTokens(JSON.stringify(messages)) +
    (schema ? estimatedTokens(JSON.stringify(schema)) : 0) +
    128
  );
}
export function contextMargin(context: number): number {
  return Math.max(384, Math.ceil(context * 0.1));
}
export function fitsContext(
  messages: readonly Message[],
  settings: ModelSettings,
  schema?: Record<string, unknown>,
  generationTokens = settings.generationTokens,
): boolean {
  return (
    estimateInput(messages, schema) +
      generationTokens +
      contextMargin(settings.contextTokens) <=
    settings.contextTokens
  );
}

export class RequestBudget {
  readonly metrics: RequestMetrics = {
    requests: 0,
    llmMs: 0,
    estimatedInputTokens: 0,
    reportedInputTokens: 0,
    reportedOutputTokens: 0,
    requestsWithUsage: 0,
    maximumEstimatedContext: 0,
  };
  readonly deadline: number;
  constructor(
    readonly settings: ModelSettings,
    start = Date.now(),
  ) {
    this.deadline = start + settings.maxSeconds * 1000;
  }
  get remaining(): number {
    return this.settings.maxRequests - this.metrics.requests;
  }
  get available(): boolean {
    return this.remaining > 0 && Date.now() < this.deadline;
  }
  next(
    messages: readonly Message[],
    schema?: Record<string, unknown>,
    generationTokens = this.settings.generationTokens,
  ): number {
    if (!this.available)
      throw new Error("Classification request or elapsed-time budget reached.");
    if (!fitsContext(messages, this.settings, schema, generationTokens))
      throw new Error(
        "Classification request exceeds the configured context estimate.",
      );
    const estimated = estimateInput(messages, schema);
    this.metrics.requests++;
    this.metrics.estimatedInputTokens += estimated;
    this.metrics.maximumEstimatedContext = Math.max(
      this.metrics.maximumEstimatedContext,
      estimated + generationTokens + contextMargin(this.settings.contextTokens),
    );
    return Math.max(
      1,
      Math.min(this.settings.timeoutSeconds * 1000, this.deadline - Date.now()),
    );
  }
}

export function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function parseJSONObject(content: string): Record<string, unknown> {
  const cleaned = content
    .trim()
    .replace(/^<think>[\s\S]*?<\/think>\s*/, "")
    .replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1");
  const data = record(JSON.parse(cleaned));
  if (!data) throw new Error("Model did not return a JSON object.");
  return data;
}
export class InferenceTransportError extends Error {
  constructor(
    message: string,
    readonly blocked = false,
  ) {
    super(message);
  }
}
export class LocalApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
function checkResponse(response: TransportResponse, generation = false): void {
  const status = response.status;
  if (status >= 200 && status < 300) return;
  let message = "request was rejected by the server.";
  if (status >= 300 && status < 400)
    message = "redirect blocked. Enter the direct API base URL.";
  else if (status === 401 || status === 403)
    message =
      "authentication failed. Check the API token and server permissions.";
  else if (status === 404)
    message = generation
      ? "chat endpoint or selected model not found. Check the API base path and exact loaded model identifier."
      : "model listing endpoint not found. Check the API base path or enter a model manually.";
  else if (status === 405 || status === 501)
    message = "API operation is unsupported.";
  else if (status === 400 || status === 422)
    message =
      "request parameters were rejected. Check the selected model, token limits and structured-output mode.";
  else if (status === 503)
    message =
      "server unavailable. Check that the selected model is loaded and the server is ready.";
  else if (status === 429)
    message = "server request limit reached. Try again when it is less busy.";
  throw new LocalApiError(status, `Inference HTTP ${status}: ${message}`);
}

/** Content-only trace: transport headers and API credentials are never exposed. */
export interface ModelExchange {
  request: number;
  ms: number;
  status?: number;
  content?: unknown;
  finishReason?: unknown;
  usage?: unknown;
  structured?: boolean;
  error?: string;
  reasoningEffort?: "none" | "low";
}

export class LocalModelClient {
  private readonly base: string;
  private structured: boolean;
  private rejectsReasoningControl = false;
  readonly settings: Readonly<ModelSettings>;
  get usingSchema() {
    return this.structured;
  }
  constructor(
    settings: ModelSettings,
    private readonly transport: Transport,
  ) {
    this.settings = Object.freeze({ ...settings });
    this.base = trustedBase(settings.apiBaseURL, settings.trustedEndpoint);
    this.structured = settings.structuredMode !== "plain";
  }
  async models(cancel = new Cancellation()): Promise<string[]> {
    cancel.check();
    const response = await this.transport(
      "GET",
      this.base + "/models",
      null,
      Math.min(this.settings.timeoutSeconds * 1000, 15000),
      cancel,
    );
    cancel.check();
    checkResponse(response);
    const list = record(response.body)?.data;
    if (!Array.isArray(list))
      throw new Error(
        "Model discovery returned an unsupported response. Enter a model identifier manually.",
      );
    return [
      ...new Set(
        list.flatMap((row) =>
          typeof record(row)?.id === "string" &&
          (record(row)!.id as string).length <= 500 &&
          !/[\p{Cc}]/u.test(record(row)!.id as string)
            ? [record(row)!.id as string]
            : [],
        ),
      ),
    ].sort();
  }
  async complete(
    messages: readonly Message[],
    budget: RequestBudget,
    cancel: Cancellation,
    schema: Record<string, unknown>,
    observe?: (exchange: ModelExchange) => void,
    options: {
      disableReasoning?: boolean;
      reasoningEffort?: "none" | "low";
      retryMalformed?: boolean;
      generationTokens?: number;
      maxAttempts?: 1 | 2;
    } = {},
  ): Promise<Record<string, unknown>> {
    if (!this.settings.modelIdentifier.trim())
      throw new Error("Choose a local model identifier.");
    const attempts = options.maxAttempts ?? 2;
    const generationTokens = Math.min(
      options.generationTokens ?? this.settings.generationTokens,
      this.settings.generationTokens,
    );
    // Every transport attempt is included in the global budget.
    for (let attempt = 0; attempt < attempts; attempt++) {
      cancel.check();
      const timeout = budget.next(
        messages,
        this.structured ? schema : undefined,
        generationTokens,
      );
      const start = Date.now();
      let response: TransportResponse;
      const reasoningEffort =
        this.structured && !this.rejectsReasoningControl
          ? (options.reasoningEffort ??
            (options.disableReasoning ||
            this.settings.provider === undefined ||
            this.settings.provider === "lm-studio"
              ? "none"
              : undefined))
          : undefined;
      const optionalReasoning = !!(
        options.disableReasoning || options.reasoningEffort
      );
      try {
        response = await this.transport(
          "POST",
          this.base + "/chat/completions",
          {
            model: this.settings.modelIdentifier,
            messages,
            temperature: 0.1,
            max_tokens: generationTokens,
            stream: false,
            ...(this.structured
              ? {
                  response_format: {
                    type: "json_schema",
                    json_schema: {
                      name: "historical_classification",
                      strict: true,
                      schema,
                    },
                  },
                  ...(reasoningEffort
                    ? { reasoning_effort: reasoningEffort }
                    : {}),
                }
              : {}),
          },
          timeout,
          cancel,
        );
      } catch (error) {
        observe?.({
          request: budget.metrics.requests,
          ms: Date.now() - start,
          error: "Inference transport failed.",
        });
        cancel.check();
        if (error instanceof InferenceTransportError) throw error;
        // A timeout / connection loss may leave the server still generating.
        // Do not issue an overlapping retry.
        throw new Error("Local inference request failed or timed out.");
      } finally {
        budget.metrics.llmMs += Date.now() - start;
      }
      cancel.check();
      if (observe) {
        const choices = record(response.body)?.choices;
        const choice = Array.isArray(choices) ? record(choices[0]) : undefined;
        observe({
          request: budget.metrics.requests,
          ms: Date.now() - start,
          status: response.status,
          content: redactModelReasoning(record(choice?.message)?.content),
          finishReason: choice?.finish_reason,
          usage: record(response.body)?.usage,
          structured: this.structured,
          ...(reasoningEffort ? { reasoningEffort } : {}),
        });
      }
      const usage = record(record(response.body)?.usage);
      const reasoning = record(
        usage?.completion_tokens_details,
      )?.reasoning_tokens;
      if (
        typeof reasoning === "number" &&
        Number.isFinite(reasoning) &&
        reasoning >= 0
      )
        budget.metrics.reportedReasoningTokens =
          (budget.metrics.reportedReasoningTokens ?? 0) + reasoning;
      if (
        usage &&
        typeof usage.prompt_tokens === "number" &&
        typeof usage.completion_tokens === "number" &&
        Number.isFinite(usage.prompt_tokens) &&
        Number.isFinite(usage.completion_tokens) &&
        usage.prompt_tokens >= 0 &&
        usage.completion_tokens >= 0
      ) {
        budget.metrics.requestsWithUsage++;
        budget.metrics.reportedInputTokens += usage.prompt_tokens;
        budget.metrics.reportedOutputTokens += usage.completion_tokens;
      }
      // Error payloads are intentionally redacted by the native transport.
      // Negotiate only our optional addition, retaining the requested schema.
      if (
        reasoningEffort &&
        optionalReasoning &&
        [400, 422].includes(response.status) &&
        attempt + 1 < attempts &&
        budget.available
      ) {
        this.rejectsReasoningControl = true;
        continue;
      }
      if (
        this.structured &&
        this.settings.structuredMode !== "schema" &&
        [400, 415, 422, 501].includes(response.status) &&
        attempt + 1 < attempts &&
        budget.available
      ) {
        this.structured = false;
        continue;
      }
      if (
        [429, 502, 503, 504].includes(response.status) &&
        attempt + 1 < attempts &&
        budget.available &&
        budget.deadline - Date.now() > 1000
      ) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            unlisten();
            resolve();
          }, 1000);
          const unlisten = cancel.listen(() => {
            clearTimeout(timer);
            reject(new Error("Classification cancelled."));
          });
        });
        continue;
      }
      checkResponse(response, true);
      const choices = record(response.body)?.choices;
      const choice = Array.isArray(choices) ? record(choices[0]) : undefined;
      if (choice?.finish_reason === "length") {
        budget.metrics.truncatedResponses =
          (budget.metrics.truncatedResponses ?? 0) + 1;
        throw new Error("Model generation reached its configured token limit.");
      }
      const content = record(choice?.message)?.content;
      try {
        if (typeof content !== "string") throw new Error();
        return parseJSONObject(content);
      } catch {
        if (
          options.retryMalformed !== false &&
          this.settings.structuredMode !== "schema" &&
          attempt + 1 < attempts &&
          budget.available
        ) {
          this.structured = false;
          continue;
        }
        throw new Error(
          "Inference API returned malformed JSON or missing chat content.",
        );
      }
    }
    throw new Error("Local request retry limit reached.");
  }
}

/** Diagnostic/export boundary: retain judgments and usage, never private model reasoning. */
export function redactModelReasoning(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactModelReasoning);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(
          ([key]) =>
            !/^(?:reasoning(?:_content)?|private_reasoning|chain_of_thought|thinking)$/iu.test(
              key,
            ),
        )
        .map(([key, v]) => [key, redactModelReasoning(v)]),
    );
  if (typeof value !== "string") return value;
  const clean = value.replace(/<think>[\s\S]*?(?:<\/think>|$)/giu, "").trim();
  if (
    /"(?:reasoning(?:_content)?|private_reasoning|chain_of_thought|thinking)"\s*:/iu.test(
      clean,
    )
  ) {
    try {
      return JSON.stringify(redactModelReasoning(JSON.parse(clean)));
    } catch {
      return "[Malformed model content omitted because it contained private reasoning fields.]";
    }
  }
  return clean;
}
