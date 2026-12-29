import {
  Cancellation,
  InferenceTransportError,
  LocalApiError,
  LocalModelClient,
  RequestBudget,
  type Transport,
} from "./client.ts";
import type { ModelSettings } from "./settings.ts";

export interface ProbeResult {
  models: string[];
  lines: string[];
}
export async function probeConnection(
  settings: ModelSettings,
  transport: Transport,
  cancel: Cancellation,
  discoverOnly = false,
): Promise<ProbeResult> {
  let httpStatus: number | undefined;
  let incompatible = false;
  let generation = false;
  const observe: Transport = async (...args) => {
    const result = await transport(...args);
    httpStatus = result.status;
    return result;
  };
  const probe = {
    ...settings,
    generationTokens: 128,
    maxRequests: 2,
    maxSeconds: Math.min(45, settings.maxSeconds),
  };
  const client = new LocalModelClient(probe, observe);
  const lines: string[] = [];
  let models: string[] = [];
  let start = Date.now();
  let discoveryError: unknown;
  let retried = false;
  try {
    models = await client.models(cancel);
    lines.push(
      `Model discovery passed in ${Date.now() - start} ms. ${models.length} identifier(s) listed.`,
    );
  } catch (error) {
    cancel.check();
    discoveryError = error;
    const reason =
      error instanceof LocalApiError ||
      error instanceof InferenceTransportError ||
      (error instanceof Error && error.message.startsWith("Model discovery"))
        ? error.message
        : "Inference request failed or timed out.";
    lines.push(
      `Model discovery unavailable (${Date.now() - start} ms). ${reason} A model identifier may be entered manually.`,
    );
  }
  lines.push(
    settings.modelIdentifier
      ? `Selected model ${settings.modelIdentifier}: ${models.includes(settings.modelIdentifier) ? "listed (listing does not prove it is loaded)" : models.length ? "not listed, generation can still verify it" : "listing unavailable"}.`
      : "Selected model: enter or discover an identifier to test generation.",
  );
  // A known authentication, routing or connectivity failure is not retried
  // with a second request. Discovery-specific HTTP/shape errors may be local
  // to /models, so allow the synthetic test for the manually selected model.
  if (
    !discoverOnly &&
    settings.modelIdentifier &&
    httpStatus !== undefined &&
    (httpStatus < 300 || httpStatus >= 400) &&
    ![401, 403, 407].includes(httpStatus) &&
    !(
      discoveryError instanceof InferenceTransportError &&
      discoveryError.blocked
    )
  ) {
    start = Date.now();
    const budget = new RequestBudget(probe);
    try {
      const result = await client.complete(
        [
          { role: "system", content: "Return only the requested JSON object." },
          {
            role: "user",
            content:
              'This is a synthetic connection check. Return exactly {"ok":true}.',
          },
        ],
        budget,
        cancel,
        {
          type: "object",
          properties: { ok: { type: "boolean" } },
          required: ["ok"],
          additionalProperties: false,
        },
      );
      generation = result.ok === true && Object.keys(result).length === 1;
      incompatible = !generation;
      lines.push(
        generation
          ? `Lightweight inference passed for the selected model in ${Date.now() - start} ms.`
          : "Lightweight inference returned unexpected JSON. Check the selected model or compatibility mode.",
      );
    } catch (error) {
      cancel.check();
      incompatible = true;
      lines.push(
        `Lightweight inference failed (${Date.now() - start} ms). ${error instanceof LocalApiError || error instanceof InferenceTransportError || (error instanceof Error && /^(?:Inference API returned malformed|Model generation reached|Local inference request failed)/u.test(error.message)) ? error.message : "Unexpected API response."}`,
      );
    }
    retried = budget.metrics.requests > 1;
    lines.push(
      `Structured output: ${generation ? (client.usingSchema ? "schema request accepted and probe conformed" : "plain JSON passed") : "unverified"}${settings.structuredMode === "plain" ? " (plain mode selected)" : !client.usingSchema ? " (schema fallback used)" : ""}.`,
    );
  } else lines.push("Lightweight inference and structured output: not tested.");
  const noRoute =
    discoveryError instanceof InferenceTransportError && discoveryError.blocked;
  lines.unshift(
    `Reachability: ${httpStatus !== undefined ? `HTTP response received (${httpStatus})` : noRoute ? "request blocked by network policy" : "no HTTP response"}.`,
    `Authentication: ${[401, 403].includes(httpStatus ?? 0) ? "failed" : generation || !discoveryError ? "accepted by server (may not require a token)" : "unverified"}.`,
    `API compatibility: ${generation ? "chat completions verified" : incompatible ? "chat completions unverified" : !discoveryError ? "model listing verified" : "unverified"}.`,
  );
  if (retried) lines.push("Generation latency includes a retry.");
  return { models, lines };
}
