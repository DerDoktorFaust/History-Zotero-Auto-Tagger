import type { ConnectionHost } from "../llm/profiles.ts";
import { embeddingCacheStatus, type SemanticHost } from "./semantic.ts";
import { preferencesChanged } from "./preferences-overview.ts";
export function bindVocabularyPreferences(pane: Element, host: ConnectionHost) {
  const find = (id: string) => pane.querySelector(`#history-vocabulary-${id}`);
  const select = find("select") as HTMLSelectElement | null;
  const status = find("status");
  if (!select || !status) return;
  const service = host.HistoryAutoTaggerVocabularies;
  if (!service) {
    status.textContent =
      "Vocabulary management is unavailable in this session; the built-in vocabulary remains available.";
    return;
  }
  const catalog = service.catalog;
  let generation = 0,
    running = false;
  const info = async () => {
    const current = ++generation;
    const item = catalog.list().find((v) => v.id === select.value);
    if (!item) return;
    find("info")!.textContent =
      `${item.name} · version ${item.version} · ${item.terms} terms · dimensions: ${item.dimensions.join(", ")} · validation passed. Fingerprint: ${item.fingerprint}.`;
    find("capabilities")!.textContent =
      item.capabilities.notices.join(" ") ||
      "Compatible specialized capabilities available; assignments remain limited to this vocabulary.";
    find("active")!.textContent =
      `Active vocabulary: ${catalog.active().identity.name} (${catalog.active().identity.version}). Running jobs retain their starting vocabulary.`;
    if (item.builtin) find("remove")?.setAttribute("disabled", "true");
    else find("remove")?.removeAttribute("disabled");
    const engine = catalog.resolve(item.fingerprint)!;
    const cache = await embeddingCacheStatus(
      host as SemanticHost,
      undefined,
      engine,
    );
    if (current === generation && pane.isConnected)
      find("cache")!.textContent = cache;
  };
  const refresh = () => {
    const id = select.value;
    select.replaceChildren();
    for (const item of catalog.list()) {
      const option = pane.ownerDocument.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "option",
      ) as HTMLOptionElement;
      option.value = item.id;
      option.textContent =
        item.name + ` (${item.version})` + (item.builtin ? " — built-in" : "");
      select.append(option);
    }
    select.value = catalog.list().some((v) => v.id === id)
      ? id
      : catalog.active().identity.id;
    void info().catch(() => {
      find("cache")!.textContent =
        "Local cache status unavailable; no network request was made.";
    });
  };
  const action = (id: string, fn: () => Promise<void>) =>
    find(id)?.addEventListener("command", async () => {
      if (running) return;
      running = true;
      try {
        await fn();
        refresh();
        preferencesChanged(pane);
      } catch (error) {
        status.textContent =
          error instanceof Error
            ? error.message
            : "Vocabulary action failed; the active vocabulary was preserved.";
      } finally {
        running = false;
      }
    });
  select.addEventListener("change", () => {
    void info().catch(() => {
      find("cache")!.textContent = "Local cache status unavailable.";
    });
  });
  action("statistics", async () => {
    if (!host.HistoryAutoTaggerStatistics)
      throw new Error("Statistics unavailable in this session.");
    await host.HistoryAutoTaggerStatistics.open(
      pane.ownerDocument.defaultView,
      { vocabularyId: select.value },
    );
  });
  action("explore", async () => {
    if (!service.openExplorer)
      throw new Error("Vocabulary Explorer unavailable in this session.");
    await service.openExplorer(pane.ownerDocument.defaultView, select.value);
  });
  action("use", async () => {
    await catalog.select(select.value);
    status.textContent =
      "Vocabulary selected for subsequent jobs. No embeddings were requested or cleared.";
  });
  action("restore", async () => {
    await catalog.restore();
    select.value = catalog.builtin.identity.id;
    status.textContent = "Built-in default restored for subsequent jobs.";
  });
  action("import", async () => {
    const id = await service.importFile(pane.ownerDocument.defaultView);
    refresh();
    if (id) {
      select.value = id;
      status.textContent =
        "Imported and validated. Choose Use Vocabulary to activate it.";
    }
  });
  action("export", async () => {
    await service.exportFile(select.value, pane.ownerDocument.defaultView);
    status.textContent =
      "Vocabulary export finished or canceled; selection unchanged.";
  });
  action("remove", async () => {
    await catalog.remove(select.value);
    select.value = catalog.active().identity.id;
    status.textContent =
      "Removed from the selection list. Original files are untouched; a read-only definition archive preserves historical reviews.";
  });
  const stop = catalog.subscribe(refresh);
  pane.ownerDocument.defaultView?.addEventListener("unload", stop, {
    once: true,
  });
  pane.addEventListener("unload", stop, { once: true });
  refresh();
  if (catalog.notice) status.textContent = catalog.notice;
}
