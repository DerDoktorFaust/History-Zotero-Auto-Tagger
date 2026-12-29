import {
  EXPLORER_PAGE_SIZE,
  VocabularyExplorer,
} from "../vocabulary/explorer.ts";
import type { VocabularyCatalog } from "../vocabulary/catalog.ts";
import type { Term } from "../vocabulary/types.ts";
import {
  findVocabularyTag,
  type VocabularySearchHost,
} from "./vocabulary-search.ts";

export interface ExplorerActions {
  statistics?(vocabularyId: string, termId: string): unknown;
  copy(text: string): void;
  find(label: string): unknown;
}
/** Shared by the native window and synthetic DOM tests. All source text uses textContent. */
export function renderVocabularyExplorer(
  root: HTMLElement,
  model: VocabularyExplorer,
  actions: ExplorerActions,
) {
  const document = root.ownerDocument;
  root.className = "vocabulary-explorer";
  const node = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    text = "",
    className = "",
  ): HTMLElementTagNameMap[K] => {
    const n = document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      tag,
    ) as HTMLElementTagNameMap[K];
    n.textContent = text;
    n.className = className;
    return n;
  };
  const notice = node("p", "", "metadata");
  notice.setAttribute("role", "status");
  const button = (label: string, run: () => unknown) => {
    const b = node("button", label);
    b.type = "button";
    b.addEventListener("click", async () => {
      try {
        await run();
      } catch (error) {
        notice.textContent =
          error instanceof Error ? error.message : "Action unavailable.";
      }
    });
    return b;
  };
  const field = (label: string, control: HTMLElement) => {
    const wrap = node("label", label);
    wrap.append(control);
    return wrap;
  };
  const vocab = node("select");
  const metadata = node("p", "", "metadata");
  const dimensions = node("p", "", "metadata");
  const search = node("input");
  search.type = "search";
  search.placeholder = "Search terms, IDs, definitions or equivalents";
  search.value = model.query;
  const facet = node("select");
  const roots = node("input");
  roots.type = "checkbox";
  const filters = node("div", "", "explorer-filters");
  filters.append(
    field("Search vocabulary", search),
    field("Classification dimension", facet),
    field("Hierarchy roots", roots),
  );
  const count = node("p", "", "metadata");
  count.setAttribute("role", "status");
  const list = node("div", "", "explorer-list");
  list.setAttribute("role", "list");
  list.setAttribute("aria-label", "Matching vocabulary terms");
  const previous = button("Previous terms", () => {
    model.page--;
    paintList();
    list.querySelector<HTMLButtonElement>("button")?.focus();
  });
  const next = button("Next terms", () => {
    model.page++;
    paintList();
    list.querySelector<HTMLButtonElement>("button")?.focus();
  });
  const pager = node("div", "", "controls");
  pager.append(previous, next);
  const detail = node("section", "", "explorer-detail");
  detail.setAttribute("aria-label", "Term details");
  const body = node("div", "", "explorer-body");
  const browse = node("section");
  browse.setAttribute("aria-label", "Vocabulary terms");
  browse.append(count, list, pager);
  body.append(browse, detail);
  root.replaceChildren(
    node("h1", "Vocabulary Explorer"),
    field("Retained vocabulary", vocab),
    metadata,
    dimensions,
    filters,
    body,
    notice,
  );
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const paintDetail = (focus = false) => {
    detail.replaceChildren();
    const term = model.term;
    if (!term) {
      detail.append(
        node(
          "p",
          "Select a term to inspect its definition and relationships.",
          "metadata",
        ),
      );
      return;
    }
    const heading = node("h2", term.label);
    heading.tabIndex = -1;
    detail.append(
      heading,
      node(
        "p",
        model.engine.vocabulary.facets.find((f) => f.id === term.facet)!.name,
        "explorer-badge",
      ),
      node("p", term.id, "metadata"),
    );
    const tools = node("div", "", "controls");
    const back = button("Back", () => {
      model.back();
      syncFilters();
      paintList();
      paintDetail(true);
    });
    back.disabled = !model.canGoBack;
    tools.append(
      back,
      button("Copy label", () => {
        actions.copy(term.label);
        notice.textContent = "Label copied.";
      }),
      button("Copy ID", () => {
        actions.copy(term.id);
        notice.textContent = "Vocabulary ID copied.";
      }),
      button("Find publications with this tag…", () =>
        actions.find(term.label),
      ),
    );
    if (actions.statistics)
      tools.append(
        button("View usage statistics…", () =>
          actions.statistics!(model.vocabularyId, term.id),
        ),
      );
    detail.append(tools);
    const text = (label: string, value?: string) => {
      if (value)
        detail.append(node("h3", label), node("p", value, "explorer-text"));
    };
    text("Definition", term.definition);
    text("Scope note", term.scope_note);
    text("Synonyms and multilingual equivalents", term.aliases.join(" · "));
    const relationships = model.engine.relationships(term.id)!;
    const group = (label: string, terms: readonly Term[]) => {
      if (!terms.length) return;
      const section = node("section");
      section.append(node("h3", label));
      const links = node("div", "", "explorer-links");
      section.append(links);
      let page = 0;
      const unique = [...new Map(terms.map((t) => [t.id, t])).values()];
      const paint = () => {
        links.replaceChildren();
        for (const target of unique.slice(page * 50, (page + 1) * 50)) {
          links.append(
            button(target.label, () => {
              model.navigate(target.id, true);
              syncFilters();
              paintList();
              paintDetail(true);
            }),
          );
        }
        if (unique.length > 50) {
          links.append(
            node(
              "span",
              `${page * 50 + 1}–${Math.min(unique.length, (page + 1) * 50)} of ${unique.length}`,
            ),
          );
          const p = button("Previous relationships", () => {
            page--;
            paint();
            links.querySelector<HTMLButtonElement>("button")?.focus();
          });
          const n = button("Next relationships", () => {
            page++;
            paint();
            links.querySelector<HTMLButtonElement>("button")?.focus();
          });
          p.disabled = page === 0;
          n.disabled = (page + 1) * 50 >= unique.length;
          links.append(p, n);
        }
      };
      paint();
      detail.append(section);
    };
    group("Parent terms", relationships.broader);
    group("Child terms", relationships.narrower);
    group("Related terms", relationships.related);
    group("Implies", relationships.implies);
    group(
      "Geographical scope",
      (term.geographical_scope ?? []).map((id) => model.engine.get(id)!),
    );
    const dates = term.historical_dates;
    text("Historical dates", dates?.display);
    if (dates && dates.kind !== "conventional_or_event_extent") {
      const end = `${dates.end.year} ${dates.end.era}`;
      text(
        "Inclusive calendar bounds",
        dates.kind === "open_calendar_bin"
          ? `Through ${end}`
          : `${dates.start.year} ${dates.start.era} – ${end}`,
      );
    }
    if (term.historical_dates?.kind === "conventional_or_event_extent")
      text(
        "Calendar inheritance",
        "Does not inherit calendar classifications.",
      );
    const f = model.engine.vocabulary.facets.find((f) => f.id === term.facet)!;
    text("Dimension assignment rule", f.assignment_rule);
    if (term.authority_refs.length)
      text(
        "Authority references",
        term.authority_refs
          .map(
            (a) =>
              `${a.scheme}: ${a.identifier}\n${a.uri}\n${a.relationship} · verified ${a.verified_on}\n${a.verification_source}`,
          )
          .join("\n\n"),
      );
    const rules = node("details");
    rules.append(node("summary", "Vocabulary classification rules"));
    for (const rule of model.engine.vocabulary.classification_rules)
      rules.append(node("p", rule));
    detail.append(rules);
    if (focus) heading.focus();
  };
  const paintList = () => {
    const result = model.results();
    list.replaceChildren();
    count.textContent =
      `${result.total} matching terms` +
      (result.total
        ? ` · ${model.page * EXPLORER_PAGE_SIZE + 1}–${Math.min(result.total, (model.page + 1) * EXPLORER_PAGE_SIZE)}`
        : "");
    previous.disabled = model.page === 0;
    next.disabled = (model.page + 1) * EXPLORER_PAGE_SIZE >= result.total;
    for (const t of result.terms) {
      const row = node("div");
      row.setAttribute("role", "listitem");
      const b = button(t.label, () => {
        model.navigate(t.id);
        paintSelection();
        paintDetail();
      });
      b.dataset.termId = t.id;
      const dimension = model.engine.vocabulary.facets.find(
        (f) => f.id === t.facet,
      )!.name;
      b.append(node("span", dimension, "metadata"));
      b.setAttribute("aria-label", `${t.label}, ${dimension}`);
      row.append(b);
      list.append(row);
    }
    paintSelection();
  };
  const paintSelection = () => {
    const buttons = Array.from(
      list.querySelectorAll<HTMLButtonElement>("button"),
    );
    const current =
      buttons.find((b) => b.dataset.termId === model.termId) ?? buttons[0];
    for (const b of buttons) {
      b.tabIndex = b === current ? 0 : -1;
      if (b.dataset.termId === model.termId)
        b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    }
  };
  const syncFilters = () => {
    clearTimeout(timer);
    search.value = model.query;
    facet.value = model.facet;
    roots.checked = model.rootsOnly;
  };
  const refresh = () => {
    if (disposed) return;
    model.refresh();
    vocab.replaceChildren();
    for (const info of model.catalog.list()) {
      const option = node("option", info.name);
      option.value = info.id;
      vocab.append(option);
    }
    vocab.value = model.vocabularyId;
    const info = model.catalog.list().find((v) => v.id === model.vocabularyId)!;
    metadata.textContent = `Version ${info.version} · ${info.builtin ? "Built-in" : "Imported"} vocabulary · ${model.catalog.active().identity.id === info.id ? "Active" : "Inactive"} · ${info.terms} terms · Validated`;
    dimensions.textContent = `Dimensions: ${info.dimensions.join(" · ")}`;
    facet.replaceChildren(node("option", "All dimensions"));
    facet.firstElementChild!.setAttribute("value", "");
    for (const f of model.engine.vocabulary.facets) {
      const option = node("option", f.name);
      option.value = f.id;
      facet.append(option);
    }
    syncFilters();
    paintList();
    paintDetail();
  };
  vocab.addEventListener("change", () => {
    model.inspect(vocab.value);
    refresh();
  });
  search.addEventListener("input", () => {
    clearTimeout(timer);
    model.query = search.value;
    model.page = 0;
    timer = setTimeout(() => {
      if (!disposed) paintList();
    }, 100);
  });
  facet.addEventListener("change", () => {
    model.facet = facet.value;
    model.page = 0;
    paintList();
  });
  roots.addEventListener("change", () => {
    model.rootsOnly = roots.checked;
    model.page = 0;
    paintList();
  });
  list.addEventListener("keydown", (event) => {
    const rows = Array.from(list.querySelectorAll<HTMLButtonElement>("button"));
    const index = rows.indexOf(document.activeElement as HTMLButtonElement);
    const target =
      event.key === "ArrowDown"
        ? Math.min(index + 1, rows.length - 1)
        : event.key === "ArrowUp"
          ? Math.max(0, index - 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? rows.length - 1
              : -1;
    if (target >= 0) {
      event.preventDefault();
      for (const row of rows) row.tabIndex = -1;
      if (rows[target]) rows[target]!.tabIndex = 0;
      rows[target]?.focus();
    }
  });
  const unsubscribe = model.catalog.subscribe(refresh);
  refresh();
  search.focus();
  return {
    inspect(id: string, termId?: string) {
      model.inspect(id);
      if (termId) model.navigate(termId, true);
      refresh();
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      unsubscribe();
    },
  };
}

export class VocabularyExplorerWindow {
  private window?: Window;
  private view?: ReturnType<typeof renderVocabularyExplorer>;
  private pending?: Promise<void>;
  constructor(
    private readonly catalog: VocabularyCatalog,
    private readonly host: VocabularySearchHost,
  ) {}
  async open(
    parent: Window | null,
    id?: string,
    termId?: string,
  ): Promise<void> {
    if (this.pending) await this.pending;
    if (this.window && !this.window.closed && this.view) {
      if (id) this.view.inspect(id, termId);
      this.window.focus();
      return;
    }
    if (!parent)
      throw new Error(
        "A Zotero window is required to open the Vocabulary Explorer.",
      );
    this.pending = this.create(parent, id, termId);
    try {
      await this.pending;
    } finally {
      this.pending = undefined;
    }
  }
  private async create(parent: Window, id?: string, termId?: string) {
    const window = (
      parent as Window & {
        openDialog(url: string, name: string, features: string): Window;
      }
    ).openDialog(
      "chrome://history-auto-tagger/content/review.xhtml",
      "",
      "chrome,titlebar,close,centerscreen,resizable,dialog=no,width=980,height=780",
    );
    if (!window) throw new Error("Unable to open Vocabulary Explorer.");
    this.window = window;
    try {
      await new Promise<void>((resolve, reject) => {
        const start = Date.now();
        const timer = setInterval(() => {
          if (window.closed || Date.now() - start > 10000) {
            clearInterval(timer);
            reject(new Error("Vocabulary Explorer did not load."));
          } else if (window.document.getElementById("review-root")) {
            clearInterval(timer);
            resolve();
          }
        }, 25);
      });
      if (this.window !== window || window.closed) return;
      window.document.title =
        "Vocabulary Explorer — History Zotero Auto-Tagger";
      const root = window.document.getElementById("review-root")!;
      root.setAttribute("aria-label", "Vocabulary Explorer");
      const model = new VocabularyExplorer(this.catalog, id);
      if (termId) model.navigate(termId, true);
      this.view = renderVocabularyExplorer(root, model, {
        copy: (text) => {
          const copy = this.host.Utilities?.Internal?.copyTextToClipboard;
          if (!copy) throw new Error("Clipboard unavailable in this session.");
          copy(text);
        },
        find: (label) => findVocabularyTag(this.host, label),
        statistics: this.host.HistoryAutoTaggerStatistics
          ? (vocabularyId, termId) =>
              this.host.HistoryAutoTaggerStatistics!.open(window, {
                vocabularyId,
                termId,
              })
          : undefined,
      });
      window.addEventListener(
        "unload",
        () => {
          this.view?.dispose();
          this.view = undefined;
        },
        { once: true },
      );
    } catch (error) {
      window.close();
      this.window = undefined;
      throw error;
    }
  }
  close() {
    this.view?.dispose();
    this.view = undefined;
    this.window?.close();
    this.window = undefined;
  }
}
