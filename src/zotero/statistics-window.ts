import {
  libraryOverview,
  performanceRows,
  performanceSummary,
  vocabularyUsage,
} from "../statistics/model.ts";
import { exportStatistics } from "../statistics/export.ts";
import {
  statisticsDefaults,
  type StatisticsScope,
  type StatisticsSnapshot,
  type Metric,
} from "../statistics/types.ts";
import type { StatisticsService } from "../statistics/service.ts";

export interface StatisticsCommands {
  open(
    parent: Window | null,
    options?: { vocabularyId?: string; termId?: string },
  ): Promise<void>;
  close(): void;
}
export interface StatisticsActions {
  libraries(): StatisticsScope[];
  selected(collection?: boolean): StatisticsScope | undefined;
  select(scope: StatisticsScope, ids: number[]): Promise<unknown>;
  export(name: string, chunks: Iterable<string>, parent: Window): Promise<void>;
  explorer(parent: Window, id: string, termId?: string): Promise<void>;
  manager?(parent: Window): Promise<void>;
}
const number = (n: number | null) =>
  n === null
    ? "Unavailable"
    : n.toLocaleString(undefined, { maximumFractionDigits: 1 });
const percent = (n: number | null) =>
  n === null ? "Unavailable" : `${n.toFixed(1)}%`;
const time = (n: number | null) =>
  n === null ? "Unavailable" : `${(n / 1000).toFixed(1)}s`;
export function renderStatistics(
  root: HTMLElement,
  service: StatisticsService,
  actions: StatisticsActions,
  initial?: { vocabularyId?: string; termId?: string },
) {
  const document = root.ownerDocument,
    window = document.defaultView!;
  root.className = "classification-statistics";
  let scope = actions.selected(),
    snapshot: StatisticsSnapshot | undefined,
    vocabularyId =
      initial?.vocabularyId ?? service.catalog.active().identity.id,
    tab = "overview",
    page = 0,
    disposed = false,
    calculating = false;
  const filters = statisticsDefaults();
  if (initial?.termId) {
    filters.query = initial.termId;
    tab = "usage";
  }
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
  const button = (label: string, fn: () => unknown) => {
    const b = node("button", label);
    b.type = "button";
    b.addEventListener("click", async () => {
      try {
        await fn();
      } catch (error) {
        notice.textContent =
          error instanceof Error
            ? error.message
            : "Statistics action unavailable.";
      }
    });
    return b;
  };
  const field = (label: string, input: HTMLElement) => {
    const wrap = node("label", label);
    wrap.append(input);
    return wrap;
  };
  const select = (
    values: { value: string; label: string }[],
    value: string,
    changed: (value: string) => void,
  ) => {
    const s = node("select");
    for (const v of values) {
      const o = node("option", v.label);
      o.value = v.value;
      s.append(o);
    }
    s.value = value;
    s.addEventListener("change", () => changed(s.value));
    return s;
  };
  const heading = node("h1", "Classification Statistics"),
    toolbar = node("div", "", "controls stats-toolbar"),
    scopeText = node("p", "", "metadata"),
    refreshed = node("p", "", "metadata");
  refreshed.setAttribute("role", "status");
  const library = select(
    [
      { value: "", label: "Choose a library" },
      ...actions
        .libraries()
        .map((l) => ({ value: String(l.libraryID), label: l.libraryName })),
    ],
    scope ? String(scope.libraryID) : "",
    (value) => {
      scope = actions.libraries().find((l) => String(l.libraryID) === value);
      snapshot = scope ? service.peek(scope) : undefined;
      page = 0;
      paint();
    },
  );
  const chooseVocabulary = () =>
    select(
      service.catalog
        .list()
        .map((v) => ({ value: v.id, label: `${v.name} · ${v.version}` })),
      vocabularyId,
      (value) => {
        vocabularyId = value;
        page = 0;
        paint();
      },
    );
  let vocabulary = chooseVocabulary();
  const refreshButton = button("Refresh Statistics", async () => {
    if (!scope)
      throw new Error("Choose a library before refreshing statistics.");
    if (calculating) return;
    calculating = true;
    refreshButton.disabled = true;
    notice.textContent = "Calculating local statistics…";
    const requested = { ...scope };
    try {
      const result = await service.calculate(requested, true);
      if (
        !disposed &&
        scope?.libraryID === requested.libraryID &&
        scope?.collectionID === requested.collectionID
      ) {
        snapshot = result;
        notice.textContent = "";
        paint();
      }
    } finally {
      calculating = false;
      refreshButton.disabled = false;
    }
  });
  const libraryField = field("Library", library),
    vocabularyField = field("Vocabulary usage", vocabulary);
  toolbar.append(
    libraryField,
    vocabularyField,
    button("Use selected collection", () => {
      const selected = actions.selected(true);
      if (!selected) throw new Error("Select one collection in Zotero first.");
      scope = selected;
      library.value = String(scope.libraryID);
      snapshot = service.peek(scope);
      page = 0;
      paint();
    }),
    button("Whole library", () => {
      if (scope) {
        scope = { libraryID: scope.libraryID, libraryName: scope.libraryName };
        snapshot = service.peek(scope);
        page = 0;
        paint();
      }
    }),
    refreshButton,
  );
  const tools = node("div", "", "controls");
  const engine = () => {
    const info =
      service.catalog.list().find((v) => v.id === vocabularyId) ??
      service.catalog
        .list()
        .find((v) => v.id === service.catalog.active().identity.id)!;
    vocabularyId = info.id;
    return service.catalog.resolve(info.fingerprint)!;
  };
  const requireSnapshot = () => {
    if (scope) snapshot = service.peek(scope) ?? snapshot;
    if (!snapshot || !scope)
      throw new Error("Refresh Statistics for the selected scope first.");
    return snapshot;
  };
  for (const format of ["json", "csv"] as const)
    tools.append(
      button(`Export ${format.toUpperCase()}…`, () => {
        const s = requireSnapshot();
        return actions.export(
          `classification-statistics-library-${s.scope.libraryID}${s.scope.collectionID ? `-collection-${s.scope.collectionID}` : ""}.${format}`,
          exportStatistics(s, engine(), service.known, filters, format),
          window,
        );
      }),
    );
  tools.append(
    button("Vocabulary Explorer…", () =>
      actions.explorer(window, vocabularyId),
    ),
  );
  if (actions.manager)
    tools.append(
      button("Classification Manager…", () => actions.manager!(window)),
    );
  const nav = node("nav", "", "controls");
  nav.setAttribute("aria-label", "Statistics areas");
  const tabs = [
    ...[
      ["Library Overview", "overview"],
      ["Vocabulary Usage", "usage"],
      ["Processing Performance", "performance"],
    ],
  ].map(([label, id]) => {
    const b = button(label!, () => {
      tab = id!;
      page = 0;
      paint();
    });
    nav.append(b);
    return { button: b, id };
  });
  const body = node("section");
  root.replaceChildren(
    heading,
    toolbar,
    scopeText,
    refreshed,
    tools,
    nav,
    notice,
    body,
  );
  const status = () => {
    if (scope) snapshot = service.peek(scope) ?? snapshot;
    scopeText.textContent = scope
      ? `${scope.libraryName}${scope.collectionID ? ` → ${scope.collectionName} · direct collection members only` : " · whole library"}`
      : "No library selected";
    refreshed.textContent = snapshot
      ? `Calculated ${new Date(snapshot.calculatedAt).toLocaleString()}${snapshot.dirty ? " · Changes detected — refresh to update" : " · Cached snapshot"}`
      : "Refresh Statistics to calculate this scope.";
  };
  const cards = (target: HTMLElement, values: [string, string][]) => {
    const grid = node("div", "", "stats-cards");
    for (const [label, value] of values) {
      const card = node("div", "", "stats-card");
      card.append(node("p", label, "metadata"), node("strong", value));
      grid.append(card);
    }
    target.append(grid);
  };
  const table = (
    target: HTMLElement,
    headers: string[],
    rows: (string | HTMLElement)[][],
  ) => {
    const t = node("table", "", "stats-table"),
      head = node("thead"),
      tr = node("tr");
    for (const h of headers) {
      const th = node("th", h);
      th.scope = "col";
      tr.append(th);
    }
    head.append(tr);
    const tbody = node("tbody");
    for (const row of rows) {
      const tr = node("tr");
      for (const value of row) {
        const td = node("td");
        if (typeof value === "string") td.textContent = value;
        else td.append(value);
        tr.append(td);
      }
      tbody.append(tr);
    }
    t.append(head, tbody);
    target.append(t);
  };
  const navigation = (label: string, ids: number[]) => {
    const b = button(label, async () => {
      const s = requireSnapshot();
      await actions.select(s.scope, ids);
      notice.textContent = `Selected available matching publications in ${s.scope.libraryName}.`;
    });
    b.disabled = !ids.length;
    return b;
  };
  const overview = () => {
    const s = requireSnapshot(),
      v = libraryOverview(s);
    body.append(node("h2", "Library Overview"));
    cards(body, [
      ["Bibliographic publications", number(v.total)],
      ["Saved classification coverage", percent(v.coverage)],
      ["Current tag assignments", number(v.totalTags)],
      ["Proven Auto-Tagger assignments", number(v.ownedTags)],
    ]);
    body.append(
      node("h3", "Classification coverage"),
      node(
        "p",
        `Compatible with ${s.activeVocabulary.name} ${s.activeVocabulary.version} and the saved configuration. Freshness uses metadata and attachment inventory/stat checks; publication text is not re-extracted.`,
        "metadata",
      ),
    );
    const categories: [
      string,
      number,
      (r: (typeof s.publications)[number]) => boolean,
    ][] = [
      [
        "Current and compatible",
        v.current,
        (r) => r.classification === "current",
      ],
      [
        "Stale — reclassification needed",
        v.stale,
        (r) => r.classification === "stale",
      ],
      [
        "Saved result, freshness unknown",
        v.unknown,
        (r) => r.classification === "unknown",
      ],
      [
        "Never classified (no retained result)",
        v.never,
        (r) => r.classification === "never",
      ],
      [
        "History unavailable",
        v.historyUnknown,
        (r) => r.classification === "history_unknown",
      ],
    ];
    table(
      body,
      ["Exclusive status", "Publications", "Share"],
      categories.map(([label, count, predicate]) => {
        const wrap = node("div", "", "stats-distribution");
        const progress = node("progress");
        progress.max = v.total || 1;
        progress.value = count;
        progress.setAttribute("aria-label", label);
        wrap.append(
          node("span", v.total ? percent((count / v.total) * 100) : "—"),
          progress,
        );
        return [
          label,
          navigation(
            number(count),
            s.publications.filter(predicate).map((r) => r.id),
          ),
          wrap,
        ];
      }),
    );
    body.append(
      node("h3", "Saved results and current application"),
      node(
        "p",
        "Application categories partition publications with saved results. Recorded acceptance plus current tag presence establishes application; tags with no ownership proof remain separate.",
        "metadata",
      ),
    );
    table(
      body,
      ["Measure", "Publications"],
      (
        [
          ["With a saved classification result", (r) => r.saved],
          ["Fully applied", (r) => r.application === "applied"],
          ["Partially applied", (r) => r.application === "partial"],
          ["Unapplied / removed", (r) => r.application === "unapplied"],
          ["Application unknown", (r) => r.application === "unknown"],
          [
            "Significant attention needed (overlaps status)",
            (r) => r.attention,
          ],
          ["Latest attempt failed (overlaps status)", (r) => r.failed],
        ] as [string, (r: (typeof s.publications)[number]) => boolean][]
      ).map(([label, predicate]) => {
        const ids = s.publications.filter(predicate).map((r) => r.id);
        return [label, navigation(number(ids.length), ids)];
      }),
    );
    body.append(
      node(
        "p",
        `Average tags per publication: ${number(v.averageTags)}. Counts exclude attachments, notes, annotations, feeds and deleted publications.`,
        "metadata",
      ),
    );
    for (const warning of s.warnings)
      body.append(node("p", warning, "metadata"));
  };
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  const usage = () => {
    const s = requireSnapshot(),
      e = engine();
    body.append(node("h2", "Vocabulary Usage"));
    const summary = node("div"),
      controls = node("div", "", "controls stats-filters"),
      results = node("section");
    const search = node("input");
    search.type = "search";
    search.value = filters.query;
    search.placeholder = "Term label or stable ID";
    const dimension = select(
      [
        { value: "", label: "All dimensions" },
        ...e.vocabulary.facets.map((f) => ({ value: f.id, label: f.name })),
      ],
      filters.dimension,
      (value) => {
        filters.dimension = value;
        page = 0;
        draw();
      },
    );
    const mode = select(
      [
        { value: "actual", label: "Current tags" },
        { value: "proposed", label: "Saved proposals" },
        { value: "owned", label: "Proven ownership" },
      ],
      filters.usage,
      (value) => {
        filters.usage = value as typeof filters.usage;
        page = 0;
        draw();
      },
    );
    const sort = select(
      [
        { value: "most", label: "Most used first" },
        { value: "least", label: "Least used first" },
        { value: "label", label: "Alphabetical" },
      ],
      filters.sort,
      (value) => {
        filters.sort = value as typeof filters.sort;
        page = 0;
        draw();
      },
    );
    const unused = node("input");
    unused.type = "checkbox";
    unused.checked = filters.unused;
    unused.addEventListener("change", () => {
      filters.unused = unused.checked;
      page = 0;
      draw();
    });
    controls.append(
      field("Search terms", search),
      field("Dimension", dimension),
      field("Count source", mode),
      field("Sort", sort),
      field("Unused in this source", unused),
    );
    search.addEventListener("input", () => {
      filters.query = search.value;
      page = 0;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        if (!disposed) draw();
      }, 100);
    });
    body.append(
      summary,
      node(
        "p",
        "Current tags use exact labels. Conflicting vocabulary meanings are ambiguous unless exact vocabulary/ID ownership resolves them. Proposals are latest saved assignments, not necessarily reviewed or applied. Proven ownership requires matching current continuity.",
        "metadata",
      ),
      controls,
      results,
    );
    if (
      s.counts.tagsUnavailable ||
      s.counts.ownershipUnavailable ||
      s.counts.missingHistoryRecords ||
      s.counts.legacyJobs
    )
      body.append(
        node(
          "p",
          "Some source data is unavailable. Usage counts are observed lower bounds; see Library Overview for availability details.",
          "metadata",
        ),
      );
    const draw = () => {
      const u = vocabularyUsage(s, e, service.known, filters);
      summary.replaceChildren();
      cards(summary, [
        ["Vocabulary terms", number(u.total)],
        ["Terms in current use", number(u.used)],
        ["Vocabulary utilization", percent(u.utilization)],
        ["Unused terms", number(u.unused)],
      ]);
      results.replaceChildren();
      const count = node(
        "p",
        `${u.rows.length.toLocaleString()} matching terms · ${filters.usage === "actual" ? "Current tag" : filters.usage === "proposed" ? "Saved proposal" : "Proven owned"} publications per term`,
        "metadata",
      );
      count.setAttribute("role", "status");
      results.append(count);
      const size = 50;
      page = Math.max(0, Math.min(page, Math.ceil(u.rows.length / size) - 1));
      table(
        results,
        [
          "Classification",
          "Dimension",
          "Current tags",
          "Proposals",
          "Owned",
          "Ambiguous",
        ],
        u.rows.slice(page * size, (page + 1) * size).map((r) => {
          const term = button(r.label, () =>
            actions.explorer(window, e.identity.id, r.id),
          );
          term.title = r.id;
          const value = navigation(number(r[filters.usage]), r.ids);
          const current = filters.usage === "actual" ? value : number(r.actual),
            proposed =
              filters.usage === "proposed" ? value : number(r.proposed),
            owned = filters.usage === "owned" ? value : number(r.owned);
          return [
            term,
            e.vocabulary.facets.find((f) => f.id === r.dimension)!.name,
            current,
            proposed,
            owned,
            number(r.ambiguous),
          ];
        }),
      );
      const pager = node("div", "", "controls"),
        previous = button("Previous terms", () => {
          page--;
          draw();
        }),
        next = button("Next terms", () => {
          page++;
          draw();
        });
      previous.disabled = page === 0;
      next.disabled = (page + 1) * size >= u.rows.length;
      pager.append(
        previous,
        node(
          "span",
          `Page ${page + 1} of ${Math.max(1, Math.ceil(u.rows.length / size))}`,
        ),
        next,
      );
      results.append(pager, node("h3", "Current tag usage by dimension"));
      table(
        results,
        [
          "Dimension",
          "Terms used / total",
          "Assignments",
          "Average per publication",
        ],
        u.dimensions.map((d) => [
          d.name,
          `${d.used} / ${d.terms}`,
          number(d.assignments),
          number(d.average),
        ]),
      );
    };
    draw();
  };
  const performance = () => {
    const s = requireSnapshot();
    body.append(node("h2", "Processing Performance"));
    const comparisons = s.comparisons ?? [];
    body.append(
      node(
        "p",
        `${comparisons.length} saved comparisons with retained summary measures in this library (saved comparison populations, independent of performance filters; collection summaries unavailable).`,
      ),
    );
    if (comparisons[0]) {
      const c = comparisons[0];
      body.append(
        node(
          "p",
          `Latest saved comparison (${c.createdAt}): ${c.summary.compared} publications compared · ${c.summary.shared} shared assignments · ${c.summary.alternativeOnly} new-only assignments · ${c.summary.originalOnly} original-only assignments · average publication Jaccard ${c.summary.averageAgreement === null ? "unavailable" : (100 * c.summary.averageAgreement).toFixed(1) + "%"}. Agreement is not accuracy.`,
        ),
      );
    }
    const controls = node("div", "", "controls stats-filters"),
      results = node("section");
    const options = (key: "model" | "connection" | "jobID") => [
      { value: "", label: "All recorded values" },
      ...[...new Set(s.performance.map((r) => r[key]))]
        .sort()
        .map((value) => ({ value, label: value })),
    ];
    const change = () => {
      try {
        draw();
      } catch (error) {
        notice.textContent =
          error instanceof Error ? error.message : "Invalid filter.";
      }
    };
    controls.append(
      field(
        "Model",
        select(options("model"), filters.model, (v) => {
          filters.model = v;
          change();
        }),
      ),
      field(
        "Connection",
        select(options("connection"), filters.connection, (v) => {
          filters.connection = v;
          change();
        }),
      ),
      field(
        "Batch",
        select(options("jobID"), filters.batch, (v) => {
          filters.batch = v;
          change();
        }),
      ),
    );
    const vocabularies = new Map(
      s.performance.flatMap((r) =>
        r.vocabulary
          ? [
              [
                r.vocabulary.fingerprint,
                {
                  value: r.vocabulary.fingerprint,
                  label: `${r.vocabulary.name} · ${r.vocabulary.version}`,
                },
              ] as const,
            ]
          : [],
      ),
    );
    controls.append(
      field(
        "Historical vocabulary / version",
        select(
          [{ value: "", label: "All vocabularies" }, ...vocabularies.values()],
          filters.vocabulary,
          (v) => {
            filters.vocabulary = v;
            change();
          },
        ),
      ),
    );
    for (const key of ["from", "to"] as const) {
      const input = node("input");
      input.type = "date";
      input.value = filters[key];
      input.addEventListener("change", () => {
        filters[key] = input.value;
        change();
      });
      controls.append(
        field(key === "from" ? "From (inclusive)" : "To (inclusive)", input),
      );
    }
    body.append(controls, results);
    if (s.counts.missingHistoryRecords || s.counts.legacyJobs)
      body.append(
        node(
          "p",
          "Some retained history is unavailable or cannot be scoped. These summaries cover readable records only.",
          "metadata",
        ),
      );
    const metricText = (m: Metric) =>
      `${number(m.value)} · ${m.available} observed, ${m.missing} missing`;
    const draw = () => {
      const rows = performanceRows(s.performance, filters),
        p = performanceSummary(rows);
      results.replaceChildren();
      cards(results, [
        ["Retained classification jobs", number(p.jobs)],
        ["Publications processed (attempts)", number(p.processed)],
        ["Unique publications processed", number(p.unique)],
        ["Document cache hit rate", percent(p.cacheHitRate)],
      ]);
      results.append(
        node(
          "p",
          `${p.cacheObserved} processed records have paired cache metrics. Performance filters affect historical metrics only; library and usage counts remain current-state snapshots.`,
          "metadata",
        ),
      );
      table(
        results,
        ["Metric", "Observed value / availability"],
        [
          [
            "Active publication processing time (sum)",
            `${time(p.activeMs.value)} · ${p.activeMs.available} observed, ${p.activeMs.missing} missing`,
          ],
          ["Average publication processing time", time(p.averageMs)],
          ["Median publication processing time", time(p.medianMs)],
          ["Classification requests", metricText(p.requests)],
          ["Embedding requests", metricText(p.embeddingRequests)],
          ["Document embedding inputs reused (hits)", metricText(p.hits)],
          [
            "Document embedding inputs generated (misses)",
            metricText(p.misses),
          ],
          ["Embedding requests avoided", metricText(p.avoided)],
          [
            "Successful with informational notices",
            number(p.informationalNotices),
          ],
          ["Significant operational failures / attention", number(p.attention)],
          [
            "Attention reasons",
            p.attentionReasons.join("; ") || "None recorded",
          ],
          ...Object.entries(p.outcomes).map(([key, value]) => [
            key,
            number(value),
          ]),
        ],
      );
      results.append(
        node("h3", "Average publication processing time by connection"),
      );
      const connections = [...new Set(rows.map((r) => r.connection))].sort(),
        groups = connections.map((connection) => ({
          connection,
          summary: performanceSummary(
            rows.filter((r) => r.connection === connection),
          ),
        }));
      const max = Math.max(1, ...groups.map((g) => g.summary.averageMs ?? 0));
      table(
        results,
        [
          "Connection",
          "Average processing time",
          "Processed",
          "Average requests / observed item",
          "Operational success",
        ],
        groups.map(({ connection, summary: p }) => {
          const bar = node("div", "", "stats-distribution"),
            meter = node("meter");
          meter.min = 0;
          meter.max = max;
          meter.value = p.averageMs ?? 0;
          meter.setAttribute(
            "aria-label",
            `${connection} average processing time`,
          );
          bar.append(node("span", time(p.averageMs)), meter);
          return [
            connection,
            bar,
            number(p.processed),
            p.requests.available
              ? number(p.requests.value! / p.requests.available)
              : "Unavailable",
            p.processed
              ? percent(((p.outcomes.successful ?? 0) / p.processed) * 100)
              : "Unavailable",
          ];
        }),
      );
      results.append(
        node(
          "p",
          "Operational success is completion without significant processing failures; it does not measure scholarly classification accuracy. Active time sums recorded publication durations, excluding unrecorded retries and job-level overhead. Missing metrics are never replaced with zero.",
          "metadata",
        ),
      );
    };
    change();
  };
  const paint = () => {
    if (disposed) return;
    if (scope) snapshot = service.peek(scope) ?? snapshot;
    status();
    body.replaceChildren();
    tabs.forEach((t) =>
      t.button.setAttribute("aria-pressed", String(t.id === tab)),
    );
    if (!snapshot) {
      body.append(
        node("p", "Choose a scope and refresh to calculate statistics."),
      );
      return;
    }
    if (tab === "overview") overview();
    else if (tab === "usage") usage();
    else performance();
  };
  const unsubscribe = service.subscribe(() => {
    if (disposed) return;
    status();
  });
  const catalog = service.catalog.subscribe(() => {
    const current = engine();
    vocabularyId = current.identity.id;
    vocabulary = chooseVocabulary();
    vocabularyField.replaceChildren(
      node("span", "Vocabulary usage"),
      vocabulary,
    );
    filters.dimension = "";
    page = 0;
    paint();
  });
  if (scope) snapshot = service.peek(scope);
  paint();
  return {
    inspect(options?: { vocabularyId?: string; termId?: string }) {
      if (options?.vocabularyId) vocabularyId = options.vocabularyId;
      if (options?.termId) {
        filters.query = options.termId;
        tab = "usage";
      }
      vocabulary.value = vocabularyId;
      paint();
    },
    dispose() {
      disposed = true;
      clearTimeout(searchTimer);
      unsubscribe();
      catalog();
    },
  };
}

export class StatisticsWindow implements StatisticsCommands {
  private window?: Window;
  private view?: ReturnType<typeof renderStatistics>;
  private pending?: Promise<void>;
  constructor(
    readonly service: StatisticsService,
    private readonly actions: StatisticsActions,
  ) {}
  async open(
    parent: Window | null,
    options?: { vocabularyId?: string; termId?: string },
  ) {
    if (this.pending) await this.pending;
    if (this.window && !this.window.closed && this.view) {
      this.view.inspect(options);
      this.window.focus();
      return;
    }
    if (!parent) throw new Error("Open statistics from a Zotero window.");
    this.pending = this.create(parent, options);
    try {
      await this.pending;
    } finally {
      this.pending = undefined;
    }
  }
  private async create(
    parent: Window,
    options?: { vocabularyId?: string; termId?: string },
  ) {
    const window = (
      parent as Window & {
        openDialog(url: string, name: string, features: string): Window;
      }
    ).openDialog(
      "chrome://history-auto-tagger/content/review.xhtml",
      "",
      "chrome,titlebar,close,centerscreen,resizable,dialog=no,width=1080,height=840",
    );
    if (!window) throw new Error("Unable to open Classification Statistics.");
    this.window = window;
    try {
      await new Promise<void>((resolve, reject) => {
        const start = Date.now(),
          timer = setInterval(() => {
            if (window.closed || Date.now() - start > 10000) {
              clearInterval(timer);
              reject(new Error("Statistics window did not load."));
            } else if (window.document.getElementById("review-root")) {
              clearInterval(timer);
              resolve();
            }
          }, 25);
      });
      if (this.window !== window || window.closed) return;
      window.document.title =
        "Classification Statistics — History Zotero Auto-Tagger";
      const root = window.document.getElementById("review-root")!;
      root.setAttribute("aria-label", "Classification Statistics");
      this.view = renderStatistics(root, this.service, this.actions, options);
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
  dispose() {
    this.close();
    this.service.dispose();
  }
}
