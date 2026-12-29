import { readProfiles } from "../llm/profiles.ts";
import { readSemanticSettings } from "../semantic/settings.ts";
import {
  cacheStatisticsLabel,
  cacheSizeLabel,
  capacityLabel,
  combinedCacheBytes,
  readDocumentCacheLimitMiB,
  MIB,
} from "../semantic/cache-management.ts";
import { embeddingCacheStatus, type SemanticHost } from "./semantic.ts";

export function preferencesChanged(pane: Element, cacheChanged = false) {
  pane.dispatchEvent(
    new Event(
      cacheChanged ? "history-cache-changed" : "history-settings-changed",
    ),
  );
}
/** Native tabs keep their controls mounted; navigation changes only action visibility. */
export function bindPreferencesNavigation(pane: Element) {
  const tabs = pane.querySelector("#history-settings-tabs") as
    | (Element & { selectedIndex?: number })
    | null;
  const actions = pane.querySelector("#history-connection-actions");
  const refresh = () => {
    const index =
      typeof tabs?.selectedIndex === "number"
        ? tabs.selectedIndex
        : Number(tabs?.getAttribute("selectedIndex") ?? 0);
    if (index === 0 || index === 3) actions?.setAttribute("hidden", "true");
    else actions?.removeAttribute("hidden");
  };
  tabs?.addEventListener("select", refresh);
  refresh();
}
/** A preferences-session test result, bound to the form that was explicitly tested. */
export function explicitTestStatus(
  pane: Element,
  kind: "connection" | "semantic",
  fields: readonly string[],
) {
  let tested: { identity: string; message: string } | undefined;
  let secretRevision = 0;
  const identity = () =>
    JSON.stringify(
      fields.map((id) => {
        const control = pane.querySelector(`#${id}`) as
          | HTMLInputElement
          | HTMLSelectElement
          | null;
        if (!control) return null;
        if (control.type === "password")
          return [!!control.value, secretRevision];
        return "checked" in control && control.type === "checkbox"
          ? control.checked
          : control.value;
      }),
    );
  const refresh = () => {
    const message =
      tested && tested.identity === identity()
        ? tested.message
        : "Not tested for these settings in this preferences session.";
    for (const id of [
      `history-${kind}-test-status`,
      `history-overview-${kind}-test-status`,
    ]) {
      const node = pane.querySelector(`#${id}`);
      if (node) node.textContent = message;
    }
  };
  for (const id of fields) {
    const control = pane.querySelector(`#${id}`) as HTMLInputElement | null;
    for (const event of ["input", "change"])
      control?.addEventListener(event, () => {
        if (control.type === "password") secretRevision++;
        refresh();
      });
  }
  refresh();
  return {
    refresh,
    record(message: string) {
      tested = { identity: identity(), message };
      refresh();
    },
  };
}

/** Read-only summaries of saved settings and local files; never contacts a server. */
export function bindPreferencesOverview(pane: Element, host: SemanticHost) {
  let generation = 0;
  const text = (name: string, value: string) => {
    const node = pane.querySelector(`#history-overview-${name}`);
    if (node) node.textContent = value;
  };
  const refreshSettings = () => {
    try {
      const state = readProfiles(host.Prefs),
        active = state.profiles.find((p) => p.id === state.activeId)!;
      text("connection", active.connectionName);
      text(
        "model",
        active.modelIdentifier || "No classification model selected",
      );
      text("analysis", active.thorough ? "Thorough" : "Balanced");
    } catch {
      text("connection", "Saved connections need attention");
      text("model", "Unavailable");
      text("analysis", "Unavailable");
    }
    try {
      const semantic = readSemanticSettings(host.Prefs);
      text("semantic", semantic.enabled ? "Enabled" : "Disabled");
      text(
        "embedding-model",
        semantic.modelIdentifier || "No embedding model selected",
      );
    } catch {
      text("semantic", "Saved settings need attention");
      text("embedding-model", "Unavailable");
    }
    text(
      "cache-limit",
      cacheSizeLabel(readDocumentCacheLimitMiB(host.Prefs) * MIB),
    );
  };
  const refresh = async () => {
    const current = ++generation;
    refreshSettings();
    const native = host.HistoryAutoTaggerSemantic;
    if (!native) {
      text("vocabulary", "Unavailable in this session");
      text("documents", "Local cache unavailable");
      text("vocabulary-cache", "Local cache unavailable");
      text(
        "cache-status",
        "Local cache storage is unavailable in this session.",
      );
      return;
    }
    const results = await Promise.allSettled([
      native.vocabulary(),
      native.documents?.statistics?.(),
      native.cache.statistics?.(),
      embeddingCacheStatus(host),
    ]);
    if (current !== generation || !pane.isConnected) return;
    const [vocabulary, documents, terms, status] = results;
    text(
      "vocabulary",
      vocabulary.status === "fulfilled"
        ? `Version ${vocabulary.value.vocabulary.vocabulary_version} · ${vocabulary.value.vocabulary.terms.length.toLocaleString()} terms · ${vocabulary.value.vocabulary.facets.length} categories`
        : "Bundled vocabulary unavailable",
    );
    text(
      "documents",
      documents.status === "fulfilled"
        ? cacheStatisticsLabel(documents.value)
        : "Local cache information unavailable",
    );
    text(
      "vocabulary-cache",
      terms.status === "fulfilled"
        ? cacheStatisticsLabel(terms.value)
        : "Local cache information unavailable",
    );
    const doc = documents.status === "fulfilled" ? documents.value : undefined;
    const termsStats = terms.status === "fulfilled" ? terms.value : undefined;
    text(
      "cache-capacity",
      "Document capacity: " +
        capacityLabel(doc, readDocumentCacheLimitMiB(host.Prefs)),
    );
    text(
      "cache-total",
      "Total embedding storage: " +
        cacheSizeLabel(combinedCacheBytes(doc, termsStats)),
    );
    text(
      "cache-status",
      status.status === "fulfilled"
        ? status.value
        : "Local compatibility status unavailable",
    );
  };
  pane.addEventListener("history-settings-changed", refreshSettings);
  pane.addEventListener("history-cache-changed", () => {
    void refresh();
  });
  pane
    .querySelector("#history-overview-refresh")
    ?.addEventListener("command", () => {
      void refresh();
    });
  void refresh();
  return { refresh };
}
