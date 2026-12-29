import {
  canInspectComparison,
  comparisonMatches,
  exportComparison,
  strategies,
  type Comparison,
  type ComparisonRow,
  type SavedComparison,
  type Strategy,
} from "../comparison/model.ts";
import type { HistorySummary } from "../history/records.ts";

export interface ComparisonActions {
  label?(id: string, vocabulary?: string): string;
  dimensionLabel?(id: string): string;
  summaries(): Promise<HistorySummary[]>;
  saved(): Promise<SavedComparison[]>;
  load(
    original: string,
    alternative: string,
    scope?: string[],
  ): Promise<Comparison>;
  save(c: Comparison, scope?: string[]): Promise<void>;
  delete(id: string): Promise<void>;
  preview(c: Comparison, strategy: Strategy, keys: Set<string>): Promise<void>;
  export(name: string, chunks: Iterable<string>): Promise<void>;
}
/** Mounted inside Classification Manager. Only 50 publications and one term
 * detail are rendered; local browsing never performs inference or history reads. */
export async function renderComparisonPanel(
  root: HTMLElement,
  actions: ComparisonActions,
  initial?: { original: string; scope?: string[] },
) {
  const document = root.ownerDocument;
  const node = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    text = "",
    className = "",
  ) => {
    const e = document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      tag,
    ) as HTMLElementTagNameMap[K];
    e.textContent = text;
    e.className = className;
    return e;
  };
  const notice = node("p");
  notice.setAttribute("role", "status");
  const content = node("section"),
    controls = node("div", "", "cm-actions");
  let busy = false,
    comparison: Comparison | undefined,
    page = 0,
    query = "",
    dimension = "",
    significant = false,
    strategy: Strategy | "" = "",
    scope = initial?.scope;
  let staleReference = false;
  const selected = new Set<string>();
  const button = (label: string, fn: () => unknown) => {
    const b = node("button", label);
    b.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      b.disabled = true;
      try {
        await fn();
      } catch (error) {
        notice.textContent =
          error instanceof Error ? error.message : "Comparison unavailable.";
      } finally {
        busy = false;
        b.disabled = false;
      }
    });
    return b;
  };
  const field = (label: string, e: HTMLElement) => {
    const l = node("label", label);
    l.append(e);
    return l;
  };
  const original = node("select"),
    alternative = node("select");
  original.setAttribute("aria-label", "Original result or batch");
  alternative.setAttribute("aria-label", "Alternative result or batch");
  root.replaceChildren(
    node("h2", "Batch Classification Comparison"),
    node(
      "p",
      "Compare saved results locally. Agreement measures set overlap, not classification accuracy. Source results are preserved; no strategy is selected automatically.",
    ),
    controls,
    notice,
    content,
  );
  const jobs = (await actions.summaries()).filter(canInspectComparison);
  for (const select of [original, alternative]) {
    const empty = node("option", "Choose saved results…");
    empty.value = "";
    select.append(empty);
    for (const j of jobs) {
      const o = node(
        "option",
        `${j.modelIdentity?.connection ?? "Connection not recorded"} · ${j.model} · ${j.timestamp} · ${j.id}`,
      );
      o.value = j.id;
      select.append(o);
    }
  }
  original.value = initial?.original ?? "";
  alternative.value = "";
  const detail = (row: ComparisonRow, target: HTMLElement) => {
    const describe = (ids: string[], fingerprint?: string) =>
      ids
        .map((id) => {
          const stable = id.startsWith("alternative:")
            ? id.slice(id.indexOf(":", 12) + 1)
            : id;
          const label = actions.label?.(stable, fingerprint);
          return label && label !== stable ? `${label} (${stable})` : stable;
        })
        .join("; ") || "None";
    target.replaceChildren();
    for (const [label, result] of [
      ["Original", row.original],
      ["Alternative", row.alternative],
    ] as const) {
      target.append(
        node("h4", label),
        node(
          "p",
          result
            ? `${result.identity.model?.connection ?? "Connection unknown"} · ${result.identity.model?.model ?? result.identity.configuredModel ?? "Model unknown"} · ${result.identity.model?.backend ?? "Backend unknown"} · ${result.identity.model?.endpoint ?? "Endpoint unknown"} · ${result.identity.date} · ${result.identity.vocabulary?.name ?? "Vocabulary unknown"} ${result.identity.vocabulary?.version ?? ""} · server-reported revision ${result.identity.model?.revision ?? "not exposed"} · response models ${(result.identity.model?.responseModels ?? []).join("; ") || "not retained"} · backend fingerprints ${(result.identity.model?.backendFingerprints ?? []).join("; ") || "not retained"} · vocabulary fingerprint ${result.identity.vocabulary?.fingerprint ?? "unknown"} · ${result.status}`
            : "Missing result",
        ),
      );
    }
    if (row.unique === null)
      target.append(
        node(
          "p",
          `Retained original classifications: ${describe(row.original?.terms ?? [], row.original?.identity.vocabulary?.fingerprint)}`,
        ),
        node(
          "p",
          `Retained alternative classifications (may be partial): ${describe(row.alternative?.terms ?? [], row.alternative?.identity.vocabulary?.fingerprint)}`,
        ),
      );
    target.append(
      node(
        "p",
        `Shared IDs: ${describe(row.shared, row.original?.identity.vocabulary?.fingerprint)}`,
      ),
      node(
        "p",
        `Original-only IDs: ${describe(row.originalOnly, row.original?.identity.vocabulary?.fingerprint)}`,
      ),
      node(
        "p",
        `New-only IDs: ${describe(row.alternativeOnly, row.alternative?.identity.vocabulary?.fingerprint)}`,
        "comparison-new",
      ),
      node(
        "p",
        `Assignment origins: ${JSON.stringify(row.origins)}. Deterministic metrics are omitted when unavailable.`,
      ),
      node("p", row.limitations.join(" ")),
    );
  };
  const render = () => {
    const c = comparison;
    if (!c) return;
    const s = c.summary;
    content.replaceChildren(
      node(
        "p",
        `${s.compared} publications compared · ${s.identical} identical · ${s.discovered} with newly discovered classifications · ${s.omitted} with omissions · ${s.missing} missing results · ${s.limited} limited comparisons · ${s.failures} failed/incomplete pairs`,
      ),
    );
    content.append(
      node(
        "p",
        "Assignment totals below cover paired completed results with the same vocabulary. Methodologically limited pairs remain labeled; missing and failed results contribute no empty sets. Consolidation uses accepted source sets, which can differ from these saved proposal sets.",
      ),
    );
    const totals = node("div", "", "comparison-totals");
    totals.append(
      node(
        "section",
        `Original\n${(s.shared + s.originalOnly).toLocaleString()} tag assignments`,
      ),
      node(
        "section",
        `Alternative\n${(s.shared + s.alternativeOnly).toLocaleString()} tag assignments`,
      ),
    );
    const venn = node("div", "", "comparison-overlap");
    venn.setAttribute(
      "aria-label",
      `Original only ${s.originalOnly}; shared ${s.shared}; new only ${s.alternativeOnly}`,
    );
    for (const [n, label] of [
      [s.originalOnly, "Original only"],
      [s.shared, "Shared"],
      [s.alternativeOnly, "New only"],
    ] as const) {
      const part = node("div");
      part.append(node("strong", n.toLocaleString()), node("span", label));
      venn.append(part);
    }
    content.append(
      totals,
      venn,
      node(
        "p",
        `Assignment Jaccard: ${s.combined ? ((100 * s.shared) / s.combined).toFixed(1) + "%" : s.compared ? "100%" : "Unavailable"} · Average publication agreement: ${s.averageAgreement === null ? "Unavailable" : (s.averageAgreement * 100).toFixed(1) + "%"} · ${s.combined.toLocaleString()} combined assignments · ${s.uniqueVocabularyTerms.toLocaleString()} unique vocabulary terms`,
      ),
      node(
        "p",
        `Paired duration (${s.durationObserved} observations): ${s.originalMs} / ${s.alternativeMs} ms. Paired classification requests (${s.requestsObserved} observations): ${s.originalRequests} / ${s.alternativeRequests}.`,
      ),
    );
    const table = node("table"),
      header = node("tr");
    for (const label of ["Dimension", "Shared", "Original only", "New only"])
      header.append(node("th", label));
    table.append(header);
    for (const [d, counts] of Object.entries(s.dimensions)) {
      const r = node("tr");
      for (const v of [
        actions.dimensionLabel?.(d) ?? d,
        counts.shared,
        counts.originalOnly,
        counts.alternativeOnly,
      ])
        r.append(node("td", String(v)));
      table.append(r);
    }
    content.append(node("h3", "Differences by dimension"), table);
    const choices = node("select");
    choices.setAttribute("aria-label", "Consolidation strategy");
    const blank = node("option", "Choose a consolidation strategy…");
    blank.value = "";
    choices.append(blank);
    for (const [value, label] of Object.entries(strategies)) {
      const o = node("option", label);
      o.value = value;
      choices.append(o);
    }
    choices.value = strategy;
    choices.addEventListener("change", () => {
      strategy = choices.value as Strategy;
    });
    const scopeChoice = node("select");
    scopeChoice.setAttribute("aria-label", "Consolidation publication scope");
    for (const [value, label] of [
      ["all", "Entire compatible comparison"],
      ["selected", "Selected publications"],
    ]) {
      const o = node("option", label);
      o.value = value!;
      scopeChoice.append(o);
    }
    scopeChoice.value = "all";
    const preview = button("Preview actual Zotero tag changes…", async () => {
      if (staleReference)
        throw new Error(
          "Create a fresh comparison before consolidation; saved source state changed.",
        );
      if (!strategy)
        throw new Error("Explicitly choose a consolidation strategy first.");
      const keys =
        scopeChoice.value === "selected"
          ? selected
          : new Set(c.rows.map((r) => r.key));
      if (!keys.size) throw new Error("Select publications first.");
      await actions.preview(c, strategy, keys);
    });
    const exports = node("div", "", "cm-actions");
    exports.append(
      button("Save comparison without applying changes", async () => {
        await actions.save(c, scope);
        notice.textContent =
          "Comparison saved with references to its source results. No tags changed.";
      }),
      button("Export comparison JSON…", () =>
        actions.export(
          `${c.original}-${c.alternative}-comparison.json`,
          exportComparison(c, "json"),
        ),
      ),
      button("Export comparison CSV…", () =>
        actions.export(
          `${c.original}-${c.alternative}-comparison.csv`,
          exportComparison(c, "csv"),
        ),
      ),
    );
    content.append(
      node("h3", "Consolidation strategy"),
      choices,
      scopeChoice,
      preview,
      node(
        "p",
        "Consolidation uses explicitly accepted source sets. Preview validates the active vocabulary and source state, reports exclusions and conflicts, and shows actual additions, owned removals and preserved existing tags. Confirmation and undo use Tag Management.",
      ),
      exports,
    );
    const search = node("input");
    search.type = "search";
    search.value = query;
    search.setAttribute(
      "aria-label",
      "Search comparison by publication title or creator",
    );
    search.placeholder = "Publication title or creator";
    const dim = node("select");
    dim.setAttribute("aria-label", "Filter comparison dimension");
    for (const d of ["", ...Object.keys(s.dimensions)]) {
      const o = node(
        "option",
        d ? (actions.dimensionLabel?.(d) ?? d) : "All dimensions",
      );
      o.value = d;
      dim.append(o);
    }
    dim.value = dimension;
    const sig = node("input");
    sig.type = "checkbox";
    sig.checked = significant;
    const list = node("section"),
      pager = node("div", "", "cm-actions");
    const rows = () => {
      const matching = c.rows.filter((r) =>
          comparisonMatches(r, query, dimension, significant),
        ),
        pages = Math.max(1, Math.ceil(matching.length / 50));
      page = Math.min(page, pages - 1);
      list.replaceChildren(
        node(
          "p",
          `${matching.length} matching publications · ${selected.size} selected`,
        ),
      );
      for (const row of matching.slice(page * 50, (page + 1) * 50)) {
        const section = node("section"),
          check = node("input"),
          publication = (row.original ?? row.alternative)!.publication;
        check.type = "checkbox";
        check.checked = selected.has(row.key);
        check.setAttribute("aria-label", `Select ${publication.title}`);
        check.addEventListener("change", () => {
          if (check.checked) selected.add(row.key);
          else selected.delete(row.key);
        });
        const details = node("details"),
          inner = node("div");
        details.append(
          node(
            "summary",
            `${publication.title} · ${row.unique === null ? "Set differences unavailable" : `+${row.alternativeOnly.length} new / −${row.originalOnly.length} omitted`} · ${row.agreement === null ? "Unavailable" : (100 * row.agreement).toFixed(1) + "%"}${row.limitations.length ? " · limitations" : ""}`,
          ),
          inner,
        );
        details.addEventListener("toggle", () => {
          if (details.open) detail(row, inner);
          else inner.replaceChildren();
        });
        section.append(check, details);
        list.append(section);
      }
      pager.replaceChildren(
        button("Previous comparisons", () => {
          page = Math.max(0, page - 1);
          rows();
        }),
        node("span", `Page ${page + 1} of ${pages}`),
        button("Next comparisons", () => {
          page = Math.min(pages - 1, page + 1);
          rows();
        }),
        button("Select all matching comparisons", () => {
          matching.forEach((r) => selected.add(r.key));
          rows();
        }),
        button("Clear comparison selection", () => {
          selected.clear();
          rows();
        }),
      );
    };
    search.addEventListener("input", () => {
      query = search.value;
      page = 0;
      rows();
    });
    dim.addEventListener("change", () => {
      dimension = dim.value;
      page = 0;
      rows();
    });
    sig.addEventListener("change", () => {
      significant = sig.checked;
      page = 0;
      rows();
    });
    content.append(
      node("h3", "Publications"),
      search,
      dim,
      field("Significant differences only", sig),
      list,
      pager,
    );
    rows();
  };
  controls.append(
    field("Original results", original),
    field("Alternative results", alternative),
    button("Compare saved results", async () => {
      if (!original.value || !alternative.value)
        throw new Error("Choose both saved results.");
      comparison = await actions.load(original.value, alternative.value, scope);
      staleReference = false;
      strategy = "";
      selected.clear();
      page = 0;
      render();
    }),
  );
  const saved = node("section");
  root.append(saved);
  const savedRows = await actions.saved();
  const savedSelect = node("select");
  savedSelect.setAttribute("aria-label", "Saved comparisons");
  for (const c of savedRows) {
    const o = node(
      "option",
      `${c.createdAt} · ${c.original} / ${c.alternative}`,
    );
    o.value = c.id;
    savedSelect.append(o);
  }
  saved.append(
    node("h3", "Saved comparisons"),
    savedSelect,
    button("Reopen saved comparison", async () => {
      const saved = savedRows.find((c) => c.id === savedSelect.value);
      if (!saved) throw new Error("No saved comparison selected.");
      const value = await actions.load(
        saved.original,
        saved.alternative,
        saved.publications,
      );
      staleReference = saved.fingerprint !== value.fingerprint;
      notice.textContent = staleReference
        ? "Source results or review decisions changed since this comparison was saved. Showing current retained sources for read-only inspection; create a fresh comparison before consolidation. The saved reference remains preserved."
        : "Saved comparison reopened without inference.";
      comparison = value;
      scope = saved.publications;
      original.value = saved.original;
      alternative.value = saved.alternative;
      strategy = "";
      selected.clear();
      render();
    }),
    button("Delete saved comparison reference", async () => {
      if (!savedSelect.value) return;
      await actions.delete(savedSelect.value);
      notice.textContent =
        "Saved comparison reference deleted; source results and tag recovery records preserved.";
    }),
  );
}
