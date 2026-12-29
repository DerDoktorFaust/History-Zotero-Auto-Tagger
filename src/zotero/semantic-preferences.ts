import {
  bindPreferenceAutosave,
  type PreferenceAutosave,
} from "./preferences-autosave.ts";
import {
  cacheStatisticsLabel,
  cacheSizeLabel,
  capacityLabel,
  combinedCacheBytes,
  cacheCapacity,
  DOCUMENT_CACHE_PRESETS_MIB,
  MAX_DOCUMENT_CACHE_LIMIT_MIB,
  validateDocumentCacheLimitMiB,
  readDocumentCacheLimitMiB,
  saveDocumentCacheLimitMiB,
} from "../semantic/cache-management.ts";
import {
  explicitTestStatus,
  preferencesChanged,
} from "./preferences-overview.ts";
import {
  defaultSemanticExpansion,
  type SemanticExpansion,
} from "../classification/admission.ts";
import { Cancellation } from "../llm/client.ts";
import { endpoint } from "../llm/settings.ts";
import {
  embeddingProfile,
  readSemanticSettings,
  semanticDefaults,
  validateSemanticSettings,
  writeSemanticSettings,
  type SemanticSettings,
} from "../semantic/settings.ts";
import { SemanticService } from "../semantic/service.ts";
import {
  embeddingCacheStatus,
  embeddingClient,
  type SemanticHost,
} from "./semantic.ts";
import type { PromptService } from "./api.ts";

export function bindSemanticPreferences(
  pane: Element,
  host: SemanticHost,
  prompt: PromptService,
) {
  const find = (name: string) =>
    pane.querySelector(`#history-semantic-${name}`)!;
  if (!find("enabled")) return;
  const input = (name: string) => find(name) as HTMLInputElement;
  const select = (name: string) => find(name) as HTMLSelectElement;
  const status = (text: string) => {
    for (const name of ["status", "status-advanced"]) {
      const node = find(name);
      if (node) node.textContent = text;
    }
  };
  const parent = pane.ownerDocument.defaultView;
  let running: Cancellation | undefined, saved: SemanticSettings | undefined;
  let autosave: PreferenceAutosave | undefined = undefined;
  try {
    saved = readSemanticSettings(host.Prefs);
  } catch {
    status(
      "Saved semantic settings need repair. Inference connections remain intact.",
    );
  }
  const initial = saved ?? { ...semanticDefaults };
  const applyDraft = (settings: SemanticSettings) => {
    input("enabled").checked = settings.enabled;
    input("url").value = settings.apiBaseURL;
    input("model").value = settings.modelIdentifier;
    input("trust").checked = settings.trustedEndpoint === settings.apiBaseURL;
    select("auth").value = settings.auth;
    select("mode").value = settings.instructionMode;
    input("instruction").value = settings.queryInstruction;
    input("token").value = "";
    for (const key of Object.keys(
      defaultSemanticExpansion,
    ) as (keyof SemanticExpansion)[])
      input(`expansion-${key}`).value = String(
        settings.expansion?.[key] ?? defaultSemanticExpansion[key],
      );
  };
  applyDraft(initial);
  const applyLimit = () => {
    const savedLimit = readDocumentCacheLimitMiB(host.Prefs);
    input("cache-limit").value = String(savedLimit);
    input("cache-limit").max = String(MAX_DOCUMENT_CACHE_LIMIT_MIB);
    select("cache-preset").value = DOCUMENT_CACHE_PRESETS_MIB.some(
      (value) => value === savedLimit,
    )
      ? String(savedLimit)
      : savedLimit === 32
        ? "current"
        : "custom";
    showLimitInput();
  };
  function showLimitInput() {
    const custom = select("cache-preset").value === "custom";
    if (custom) find("custom-cache-limit").removeAttribute("hidden");
    else find("custom-cache-limit").setAttribute("hidden", "true");
    input("cache-limit").disabled = !custom;
  }
  select("cache-preset").addEventListener("change", () => {
    const preset = select("cache-preset").value;
    if (preset === "current")
      input("cache-limit").value = String(
        readDocumentCacheLimitMiB(host.Prefs),
      );
    else if (preset !== "custom") input("cache-limit").value = preset;
    showLimitInput();
  });
  applyLimit();
  const testStatus = explicitTestStatus(pane, "semantic", [
    "history-semantic-enabled",
    "history-semantic-url",
    "history-semantic-model",
    "history-semantic-trust",
    "history-semantic-auth",
    "history-semantic-token",
    "history-semantic-mode",
    "history-semantic-instruction",
    ...Object.keys(defaultSemanticExpansion).map(
      (key) => "history-semantic-expansion-" + key,
    ),
  ]);
  const config = (requireModel = true) =>
    validateSemanticSettings(
      {
        enabled: input("enabled").checked,
        apiBaseURL: input("url").value,
        modelIdentifier: input("model").value,
        auth: select("auth").value === "bearer" ? "bearer" : "none",
        instructionMode: select("mode").value === "query" ? "query" : "plain",
        queryInstruction: input("instruction").value,
        expansion: Object.fromEntries(
          Object.keys(defaultSemanticExpansion).map((key) => [
            key,
            Number(input(`expansion-${key}`).value),
          ]),
        ) as unknown as SemanticExpansion,
        ...(input("trust").checked
          ? { trustedEndpoint: endpoint(input("url").value).base }
          : {}),
      },
      requireModel,
    );
  const badge = () => {
    testStatus.refresh();
    input("token").disabled = select("auth").value !== "bearer";
    input("instruction").disabled = select("mode").value !== "query";
    let stored = false;
    try {
      stored = !!host.HistoryAutoTaggerCredentials?.get(
        embeddingProfile({
          ...(saved ?? initial),
          apiBaseURL: input("url").value,
          auth: select("auth").value as SemanticSettings["auth"],
          trustedEndpoint: input("trust").checked
            ? endpoint(input("url").value).base
            : undefined,
        }),
      );
    } catch {
      /* Invalid unsaved endpoint has no token. */
    }
    find("credential-status").textContent =
      select("auth").value === "bearer"
        ? stored
          ? "Saved embedding token is set."
          : "No saved embedding token for this endpoint."
        : "";
    try {
      const target = endpoint(input("url").value);
      input("trust").disabled = !target.lan;
      find("network").textContent = target.lan
        ? `Vocabulary descriptions and source passages will be sent to ${target.base}. ${target.encrypted ? "HTTPS requires a valid certificate." : "HTTP is unencrypted, including tokens and source content. Trusting this endpoint does not encrypt traffic; the server may log or retain inputs."}`
        : "Embeddings use this computer’s loopback interface, independently of the classification LLM.";
    } catch {
      input("trust").disabled = true;
      find("network").textContent =
        "Enter a valid loopback or explicitly trusted private IP endpoint.";
    }
  };
  let cacheRefresh = 0;
  const refresh = async () => {
    const generation = ++cacheRefresh;
    const native = host.HistoryAutoTaggerSemantic;
    let compatibility: string;
    try {
      compatibility = await embeddingCacheStatus(host, config(false));
    } catch {
      compatibility =
        "Stored-cache compatibility cannot be checked against this unsaved draft.";
    }
    const [documents, vocabulary] = await Promise.allSettled([
      native?.documents?.statistics?.(),
      native?.cache.statistics?.(),
    ]);
    if (generation !== cacheRefresh || !pane.isConnected) return;
    find("cache").textContent = compatibility;
    const doc = documents.status === "fulfilled" ? documents.value : undefined;
    const terms =
      vocabulary.status === "fulfilled" ? vocabulary.value : undefined;
    find("document-cache").textContent =
      "Documents: " + cacheStatisticsLabel(doc);
    find("vocabulary-cache").textContent =
      "Vocabulary: " + cacheStatisticsLabel(terms);
    const limit = readDocumentCacheLimitMiB(host.Prefs);
    find("document-capacity").textContent =
      "Document capacity: " + capacityLabel(doc, limit);
    find("cache-total").textContent =
      "Total embedding storage: " +
      cacheSizeLabel(combinedCacheBytes(doc, terms));
    const percentage = cacheCapacity(doc?.bytes, limit).percentage;
    const progress = find("cache-capacity") as HTMLProgressElement;
    if (percentage === null) progress.removeAttribute("value");
    else progress.value = Math.min(100, percentage);
    progress.setAttribute(
      "aria-valuetext",
      percentage === null
        ? "Usage unavailable"
        : `${percentage.toFixed(1)} percent used`,
    );
    find("cache-details").textContent = [
      doc
        ? `Documents: ${doc.bytes === null ? "exact size unavailable" : `${doc.bytes} bytes`}; ${doc.dimensions ?? "unknown"} vector dimensions; cached model ${doc.model ?? "unknown"}; compatibility metadata ${doc.compatibility}.`
        : "Document statistics unavailable.",
      terms
        ? `Vocabulary: ${terms.bytes === null ? "exact size unavailable" : `${terms.bytes} bytes`}; ${terms.dimensions ?? "unknown"} vector dimensions; cached model ${terms.model ?? "unknown"}; compatibility metadata ${terms.compatibility}.`
        : "Vocabulary statistics unavailable.",
    ].join(" ");
  };
  const controls = () =>
    Array.from(pane.querySelectorAll("input, select, button"));
  const action = (name: string, fn: () => Promise<void> | void) =>
    find(name).addEventListener("command", async () => {
      if (running) return;
      try {
        await fn();
      } catch {
        status(
          "Could not complete this action. Review the entered settings, local cache availability, or explicit connection result. Saved classification connections were preserved.",
        );
      }
    });
  const cacheStatus = (message: string) => {
    find("cache-status").textContent = message;
  };
  action("refresh-cache", refresh);
  if (!host.HistoryAutoTaggerSemantic?.openStorageLocation)
    find("open-cache-folder").setAttribute("disabled", "true");
  action("open-cache-folder", async () => {
    const open = host.HistoryAutoTaggerSemantic?.openStorageLocation;
    if (!open) throw new Error("Cache storage location is unavailable.");
    await open();
  });
  action("clear-documents", async () => {
    const cache = host.HistoryAutoTaggerSemantic?.documents;
    if (!cache) throw new Error("Document cache unavailable.");
    if (
      !prompt.confirm?.(
        parent,
        "Clear document cache",
        "Remove all saved document passage vectors? Missing vectors will require the embedding server again. The vocabulary cache and saved classification results are preserved.",
      )
    )
      return;
    if (cache.clear) await cache.clear();
    else await cache.write(null);
    cacheStatus("Document cache cleared. Vocabulary cache preserved.");
    await refresh();
    preferencesChanged(pane, true);
  });
  action("clear-vocabulary", async () => {
    const cache = host.HistoryAutoTaggerSemantic?.cache;
    if (!cache?.clear)
      throw new Error("Vocabulary cache management unavailable.");
    if (
      !prompt.confirm?.(
        parent,
        "Clear vocabulary cache",
        "Remove all saved vocabulary vectors? Rebuilding them requires the embedding server. The document cache and saved classification results are preserved.",
      )
    )
      return;
    await cache.clear();
    cacheStatus("Vocabulary cache cleared. Document cache preserved.");
    await refresh();
    preferencesChanged(pane, true);
  });
  const saveField = (name: string) => {
    let baseline: SemanticSettings;
    try {
      baseline = readSemanticSettings(host.Prefs);
    } catch {
      baseline = saved ?? initial;
    }
    const next: SemanticSettings = {
      ...baseline,
      expansion: { ...defaultSemanticExpansion, ...baseline.expansion },
    };
    if (name === "token") {
      const token = input("token").value.trim();
      if (!token) return;
      const target = validateSemanticSettings(
        {
          ...baseline,
          apiBaseURL: input("url").value,
          auth: select("auth").value as SemanticSettings["auth"],
          trustedEndpoint: input("trust").checked
            ? endpoint(input("url").value).base
            : undefined,
        },
        false,
      );
      if (
        target.apiBaseURL !== baseline.apiBaseURL ||
        baseline.auth !== "bearer" ||
        target.auth !== "bearer"
      )
        throw new Error(
          "Enter a valid Bearer endpoint before entering its embedding token.",
        );
      const credentials = host.HistoryAutoTaggerCredentials;
      if (
        !credentials ||
        !/^[A-Za-z0-9._~+/-]+=*$/u.test(token) ||
        token.length > 4096
      )
        throw new Error(
          "Enter a valid embedding token without spaces or line breaks.",
        );
      try {
        credentials.set(embeddingProfile(target), token);
      } catch {
        throw new Error(
          "Unable to securely save the embedding token. The previous token was kept.",
        );
      }
      input("token").value = "";
      badge();
      return;
    }
    if (name === "url" || name === "trust") {
      next.apiBaseURL = input("url").value;
      next.trustedEndpoint = input("trust").checked
        ? endpoint(next.apiBaseURL).base
        : undefined;
    } else if (name === "enabled") next.enabled = input(name).checked;
    else if (name === "model") next.modelIdentifier = input(name).value;
    else if (name === "auth")
      next.auth = select(name).value as SemanticSettings["auth"];
    else if (name === "mode")
      next.instructionMode = select(name)
        .value as SemanticSettings["instructionMode"];
    else if (name === "instruction") next.queryInstruction = input(name).value;
    else
      next.expansion![
        name.replace("expansion-", "") as keyof SemanticExpansion
      ] = input(name).valueAsNumber;
    const valid = validateSemanticSettings(next);
    if (JSON.stringify(valid) !== JSON.stringify(baseline)) {
      try {
        writeSemanticSettings(
          host.Prefs,
          valid,
          host.HistoryAutoTaggerCredentials,
        );
      } catch (error) {
        badge();
        throw error;
      }
    }
    saved = valid;
    badge();
    preferencesChanged(pane);
  };
  action("forget", () => {
    input("token").value = "";
    autosave?.flush();
    host.HistoryAutoTaggerCredentials?.forget("semantic-embedding");
    input("token").value = "";
    badge();
    status("Saved embedding token forgotten.");
  });
  const run = async (operation: "discover" | "test" | "rebuild") => {
    autosave?.flush();
    const next = config(operation !== "discover"),
      target = endpoint(next.apiBaseURL);
    if (
      operation === "rebuild" &&
      !prompt.confirm?.(
        parent,
        "Rebuild vocabulary cache",
        `Replace saved vocabulary vectors using ${next.modelIdentifier} at ${next.apiBaseURL}? This sends vocabulary descriptions to that server. The document cache is preserved.`,
      )
    )
      return;
    if (
      target.lan &&
      !prompt.confirm?.(
        parent,
        "Semantic Retrieval",
        `Contact ${next.apiBaseURL} with ${operation === "rebuild" ? "approved vocabulary descriptions" : "a model listing or synthetic input"}?${target.encrypted ? "" : " HTTP is unencrypted, including any API token."}`,
      )
    )
      return;
    const token = input("token").value.trim() || undefined;
    const client = token
      ? embeddingClient(host, next, token)
      : embeddingClient(host, next);
    const cancel = new Cancellation();
    running = cancel;
    const disabled = controls().map(
      (e) => [e, e.getAttribute("disabled")] as const,
    );
    try {
      for (const [e] of disabled) e.setAttribute("disabled", "true");
      status(
        operation === "rebuild"
          ? "Rebuilding vocabulary embeddings…"
          : "Contacting the independent embedding server…",
      );
      if (operation === "discover") {
        const models = await client.models(cancel),
          choice = { value: 0 };
        if (
          models.length &&
          prompt.select?.(
            parent,
            "Semantic Retrieval",
            "Choose an embedding model; it saves automatically. The server may also list chat models.",
            models,
            choice,
          )
        ) {
          input("model").value = models[choice.value] ?? next.modelIdentifier;
          autosave?.change(input("model"), true);
        }
        status(
          `Embedding model discovery returned ${models.length} identifier(s).`,
        );
      } else if (operation === "test") {
        await client.embed(
          [
            "Synthetic historical research connection check.",
            "Historische Forschung: eine synthetische Verbindungsprüfung.",
          ],
          cancel,
        );
        testStatus.record(
          `Embedding connection passed at ${new Date().toLocaleTimeString()}: ${next.modelIdentifier}, ${client.dimensions} dimensions.`,
        );
        status(
          `Embedding connection passed: ${next.modelIdentifier}, ${client.dimensions} dimensions, ${client.metrics.requests} request(s).`,
        );
      } else {
        const native = host.HistoryAutoTaggerSemantic;
        if (!native) throw new Error("Cache is unavailable.");
        const engine = await native.vocabulary();
        const info = await new SemanticService(
          client,
          native.cacheFor?.(engine) ?? native.cache,
        ).rebuild(engine, cancel, status);
        preferencesChanged(pane, true);
        status(
          `Vocabulary cache rebuilt: ${info.dimensions} dimensions, ${info.requests} embedding requests. Valid settings save automatically.`,
        );
      }
    } catch (error) {
      if (operation === "test" && !cancel.stopped)
        testStatus.record(
          "Explicit embedding connection test failed. Review the Semantic Retrieval message.",
        );
      throw error;
    } finally {
      for (const [e, prior] of disabled) {
        if (prior === null) e.removeAttribute("disabled");
        else e.setAttribute("disabled", prior);
      }
      running = undefined;
      input("token").value = "";
      badge();
      if (pane.isConnected) await refresh();
    }
  };
  action("discover", () => run("discover"));
  action("test", () => run("test"));
  action("rebuild", () => run("rebuild"));
  input("url").addEventListener("input", () => {
    input("trust").checked = false;
    input("token").value = "";
    badge();
  });
  select("auth").addEventListener("change", () => {
    input("token").value = "";
    badge();
  });
  select("mode").addEventListener("change", badge);
  input("trust").addEventListener("change", badge);
  const unload = () => {
    autosave?.flush();
    running?.cancel();
    input("token").value = "";
  };
  parent?.addEventListener("unload", unload, { once: true });
  pane.addEventListener("unload", unload, { once: true });
  const fields = [
    "enabled",
    "url",
    "model",
    "trust",
    "auth",
    "mode",
    "instruction",
    ...Object.keys(defaultSemanticExpansion).map((key) => `expansion-${key}`),
    "token",
  ];
  autosave = bindPreferenceAutosave(
    pane,
    fields.map((name) => ({
      control: input(name),
      save: () => saveField(name),
    })),
    status,
  );
  const saveLimit = () => {
    const value = validateDocumentCacheLimitMiB(
      input("cache-limit").valueAsNumber,
    );
    if (value !== readDocumentCacheLimitMiB(host.Prefs))
      saveDocumentCacheLimitMiB(host.Prefs, value);
    cacheStatus(
      `Capacity saved: ${value} MiB. No vectors were removed; the limit applies to future writes.`,
    );
    preferencesChanged(pane);
  };
  bindPreferenceAutosave(
    pane,
    ["cache-preset", "cache-limit"].map((name) => ({
      control: input(name),
      save: saveLimit,
    })),
    cacheStatus,
  );
  badge();
  void refresh().catch(() => {
    find("cache").textContent =
      "Vocabulary embedding cache status unavailable for the current settings.";
  });
}
