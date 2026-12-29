import type { Publication } from "../pdf/extraction.ts";
import type {
  TagManager,
  TagOperation,
  TagTarget,
} from "../application/operations.ts";
import type { PromptService } from "./api.ts";

export interface TagManagementActions {
  initialOperation?: TagOperation;
  comparisonNotice?: string;
  changed?(): Promise<void>;
  proposals(mode?: "add" | "replace"): Promise<TagTarget[]>;
  export(name: string, chunks: AsyncIterable<string>): Promise<void>;
  importSnapshot(): Promise<unknown | undefined>;
}
/** Small native tag-management surface; classification/batch layouts are retained. */
export async function openTagManagement(
  parent: Window,
  rootURI: string,
  manager: TagManager,
  selected: Publication[],
  prompt: PromptService,
  actions: TagManagementActions,
) {
  const window = (
    parent as Window & {
      openDialog(url: string, name: string, features: string): Window;
    }
  ).openDialog(
    rootURI + "content/review.xhtml",
    "",
    "chrome,titlebar,close,centerscreen,resizable,dialog=no,width=760,height=780",
  );
  if (!window) throw new Error("Unable to open Tag Management.");
  await new Promise<void>((resolve, reject) => {
    const started = Date.now(),
      timer = setInterval(() => {
        if (window.closed || Date.now() - started > 10000) {
          clearInterval(timer);
          reject(new Error("Tag Management did not load."));
        } else if (window.document.getElementById("review-root")) {
          clearInterval(timer);
          resolve();
        }
      }, 25);
  });
  window.document.title = "Tag Management — History Zotero Auto-Tagger";
  const document = window.document,
    root = document.getElementById("review-root")!;
  root.className = "tag-management";
  root.setAttribute("aria-label", "Tag Management");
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
  const notice = node("p", "", "tag-notice"),
    progress = node("p", "", "metadata"),
    detail = node("section");
  notice.setAttribute("role", "status");
  progress.setAttribute("aria-live", "polite");
  let operating = false,
    closed = false;
  const button = (
    label: string,
    run: () => void | Promise<void>,
    danger = false,
  ) => {
    const b = node("button", label, danger ? "danger" : "");
    b.addEventListener("click", async () => {
      if (operating) return;
      operating = true;
      b.disabled = true;
      notice.textContent = "";
      try {
        await run();
      } catch (error) {
        notice.textContent =
          error instanceof Error
            ? error.message
            : "Tag operation failed. Saved recovery snapshots were preserved.";
        await actions.changed?.();
      } finally {
        operating = false;
        b.disabled = false;
        refresh();
      }
    });
    return b;
  };
  const refresh = () => {
    const current = manager.current;
    progress.textContent = current
      ? `${current.done} of ${current.total} publications/items processed${current.cancel ? " · cancellation requested" : ""}`
      : "";
  };
  const unsubscribe = manager.subscribe(refresh);
  const close = () => {
    if (closed) return;
    closed = true;
    unsubscribe();
    window.close();
  };
  window.addEventListener(
    "unload",
    () => {
      closed = true;
      unsubscribe();
    },
    { once: true },
  );
  const cancellation = node("button", "Cancel after current publication");
  cancellation.addEventListener("click", () => manager.cancel());
  const summary = (op: TagOperation) =>
    `${op.targets.length} publications/items · ${op.counts.add} assignments to add · ${op.counts.remove} to remove · ${op.counts.preserve} existing assignments preserved · ${op.counts.conflicts} conflicts · ${op.counts.committed} confirmed publications/items${op.counts.actualAdd !== undefined ? ` · ${op.counts.actualAdd} confirmed added, ${op.counts.actualRemove ?? 0} confirmed removed` : ""}`;
  const chooseLibrary = (
    label: string,
    next: (id: number) => Promise<void>,
  ) => {
    detail.replaceChildren(
      node("h2", label),
      node(
        "p",
        "Choose the exact personal or group library. The current collection does not select a library for this operation.",
      ),
    );
    const select = node("select");
    select.setAttribute("aria-label", "Explicit target library");
    const empty = node("option", "Choose a library…");
    empty.value = "";
    select.append(empty);
    for (const library of manager.api.libraries()) {
      const option = node(
        "option",
        `${library.name} (${library.type}, ID ${library.id})`,
      );
      option.value = String(library.id);
      select.append(option);
    }
    detail.append(
      select,
      button("Continue", async () => {
        if (!select.value)
          throw new Error("Explicitly choose a writable library.");
        await next(Number(select.value));
      }),
    );
  };
  const exportOperation = async (op: TagOperation) => {
    const libraries = [...new Set(op.targets.map((p) => p.libraryID))];
    let libraryID = libraries[0]!;
    if (libraries.length > 1) {
      const selected = { value: 0 };
      if (
        !prompt.select?.(
          window,
          "Export recovery snapshot",
          "Choose the original library to export. Export each library separately for portable restoration.",
          libraries.map(
            (id) =>
              manager.api.libraries().find((l) => l.id === id)?.name ??
              `Library ${id}`,
          ),
          selected,
        )
      )
        return;
      libraryID = libraries[selected.value]!;
    }
    await actions.export(
      `${op.id}-library-${libraryID}-tags.json`,
      manager.exportSnapshot(op.id, libraryID),
    );
    notice.textContent =
      "Recovery snapshot exported. Restore snapshot… in Application History restores missing assignments with their saved types.";
  };
  const show = async (op: TagOperation) => {
    let exclusionsDirty = false;
    detail.replaceChildren(
      node(
        "h2",
        `${op.mode.replaceAll("_", " ")} — ${op.state.replaceAll("_", " ")}`,
      ),
      node("p", summary(op)),
    );
    detail.append(
      node(
        "p",
        `Scope: ${op.library ? `${op.library.name} (${op.library.type}, ID ${op.library.id})` : "Explicitly selected bibliographic publications only; child attachments, notes and annotations excluded"}. Categories: ${Object.entries(
          op.counts.categories,
        )
          .map(([k, v]) => `${v} ${k}`)
          .join("; ")}.`,
      ),
    );
    detail.append(
      node("p", `Excluded exact tags: ${op.exclusions.join("; ") || "None"}`),
    );
    if (op.mode === "clear_library")
      detail.append(
        node(
          "p",
          "This library-wide operation includes bibliographic publications, child and standalone attachments, notes and annotations. Other libraries and deleted items are excluded.",
          "danger",
        ),
      );
    const controls = node("div", "", "controls");
    if (op.verified)
      controls.append(
        button("Export recovery snapshot…", () => exportOperation(op)),
      );
    else
      detail.append(
        node(
          "p",
          "This recovery snapshot is incomplete or unverified. No tag changes are permitted; create a fresh preview.",
        ),
      );
    if (op.verified && ["ready", "interrupted", "cancelled"].includes(op.state))
      controls.append(
        button(
          op.state === "ready"
            ? "Confirm operation…"
            : "Resume remaining work…",
          async () => {
            if (exclusionsDirty)
              throw new Error(
                "Update exclusions and preview before confirming. No tags changed.",
              );
            if (
              [
                "clear_selected",
                "clear_library",
                "replace",
                "remove_generated",
                "undo",
                "restore",
              ].includes(op.mode)
            ) {
              if (
                !prompt.confirm?.(
                  window,
                  "Confirm tag changes",
                  summary(op) +
                    `\nExcluded exact tags: ${op.exclusions.join("; ") || "None"}\nA verified durable recovery snapshot exists. Proceed with reversible changes?`,
                )
              )
                return;
            } else if (
              !prompt.confirm?.(
                window,
                "Apply accepted classifications",
                summary(op) +
                  "\nApply the accepted classifications and preserve existing tags?",
              )
            )
              return;
            if (op.mode === "clear_library") {
              const text = { value: "" },
                phrase = `CLEAR LIBRARY ${op.library!.id}`;
              if (
                !prompt.prompt?.(
                  window,
                  "Confirm library-wide tag removal",
                  `Library: ${op.library!.name}\n${summary(op)}\nExclusions: ${op.exclusions.join("; ") || "None"}\nType exactly: ${phrase}`,
                  text,
                  null,
                  { value: false },
                ) ||
                text.value !== phrase
              )
                throw new Error(
                  "Library-wide removal was not confirmed. No tags changed.",
                );
            }
            const completed = await manager.execute(op.id);
            await actions.changed?.();
            await show(completed);
            notice.textContent = `${completed.state.replaceAll("_", " ")}. Classification history and embedding caches were preserved.`;
          },
          op.mode !== "add",
        ),
      );
    if (
      op.verified &&
      (op.counts.committed ||
        [
          "interrupted",
          "completed",
          "completed_with_conflicts",
          "cancelled",
        ].includes(op.state))
    )
      controls.append(
        button("Preview undo…", async () => {
          await show(await manager.undo(op.id));
        }),
      );
    detail.append(controls);
    if (
      op.state === "ready" &&
      ["clear_selected", "clear_library"].includes(op.mode)
    ) {
      const tags = new Set<string>();
      for (let i = 0; i < op.targets.length; i++)
        for (const t of (await manager.journal.record(op.id, i)).before.tags)
          tags.add(t.tag);
      const selected = new Set(op.exclusions),
        search = node("input"),
        list = node("div", "", "tag-exclusions");
      search.type = "search";
      search.placeholder = "Find an exact tag to preserve";
      search.setAttribute("aria-label", "Filter exact exclusion tags");
      const render = () => {
        const matching = [...tags]
          .filter((t) =>
            t.toLocaleLowerCase().includes(search.value.toLocaleLowerCase()),
          )
          .sort();
        list.replaceChildren(
          node(
            "p",
            `${selected.size} exact exclusions selected · showing ${Math.min(100, matching.length)} of ${matching.length} matching tags`,
          ),
        );
        for (const tag of matching.slice(0, 100)) {
          const label = node("label"),
            check = node("input");
          check.type = "checkbox";
          check.checked = selected.has(tag);
          check.setAttribute("aria-label", `Preserve exact tag ${tag}`);
          check.addEventListener("change", () => {
            exclusionsDirty = true;
            notice.textContent =
              "Exclusions changed. Update exclusions and preview before confirming.";
            if (check.checked) selected.add(tag);
            else selected.delete(tag);
          });
          label.append(check, node("span", tag));
          list.append(label);
        }
      };
      search.addEventListener("input", render);
      render();
      detail.append(
        node("h3", "Tags to preserve"),
        search,
        list,
        button("Update exclusions and preview", async () => {
          await show(await manager.exclusions(op.id, [...selected]));
        }),
      );
    }
    const rows = node("details");
    rows.append(
      node(
        "summary",
        "Affected items and conflicts (first 100; full details in recovery snapshot)",
      ),
    );
    for (let i = 0; i < Math.min(100, op.targets.length); i++) {
      let record;
      try {
        record = await manager.journal.record(op.id, i);
      } catch {
        rows.append(
          node(
            "p",
            "A publication snapshot is unavailable; original files were preserved.",
          ),
        );
        continue;
      }
      const item = node("details"),
        labels = (tags: { tag: string; type: number }[]) =>
          tags.map((t) => `${t.tag} (type ${t.type})`).join("; ") || "None";
      item.append(
        node(
          "summary",
          `${record.before.publication.title} · ${record.status} · +${record.added.length} / −${record.removed.length} · ${record.retained.length} preserved`,
        ),
        node("p", `Add: ${labels(record.added)}`),
        node("p", `Remove: ${labels(record.removed)}`),
        node("p", `Existing tags preserved: ${labels(record.retained)}`),
        node("p", record.conflicts.join(" ")),
      );
      rows.append(item);
    }
    detail.append(rows);
  };
  const history = async () => {
    detail.replaceChildren(
      node("h2", "Tag Application History"),
      node(
        "p",
        "These operations record actual tag changes separately from classifications and embeddings. Recovery and undo never require inference.",
      ),
    );
    detail.append(
      button("Restore snapshot…", () =>
        chooseLibrary("Restore a portable recovery snapshot", async (id) => {
          const snapshot = await actions.importSnapshot();
          if (snapshot !== undefined)
            await show(await manager.restore(snapshot, id));
        }),
      ),
    );
    for (const op of await manager.journal.list()) {
      const row = node("section", "", "tag-history-entry");
      row.append(
        node(
          "h3",
          `${op.mode.replaceAll("_", " ")} · ${new Date(op.createdAt).toLocaleString()}`,
        ),
        node("p", `${op.state.replaceAll("_", " ")} · ${summary(op)}`),
        button("Review operation / undo…", () => show(op)),
      );
      detail.append(row);
    }
  };
  const card = (
    title: string,
    entries: {
      title: string;
      description?: string;
      run(): void | Promise<void>;
      danger?: boolean;
    }[],
    danger = false,
  ) => {
    const section = node("section", "", "tag-management-card");
    section.append(node("h2", title, danger ? "danger" : ""));
    for (const entry of entries) {
      const b = button("", entry.run, entry.danger);
      b.className += " tag-management-row";
      b.append(node("span", entry.title), node("span", "›", "tag-chevron"));
      if (entry.description) b.append(node("small", entry.description));
      section.append(b);
    }
    return section;
  };
  const fromSelection = () => {
    if (!selected.length)
      throw new Error("Select bibliographic publications first.");
    return selected.map((publication) => ({ publication }));
  };
  root.replaceChildren(
    node("h1", "Tag Management"),
    node("p", actions.comparisonNotice ?? ""),
    node(
      "p",
      `${selected.length} selected bibliographic publications · classification and tag changes are separate`,
      "metadata",
    ),
    card("Apply classifications", [
      {
        title: "Add proposed tags",
        description:
          "Apply accepted classifications and preserve all existing tags",
        run: async () =>
          show(await manager.prepare("add", await actions.proposals("add"))),
      },
      {
        title: "Replace generated tags",
        description:
          "Update only classifications whose Auto-Tagger ownership can be established",
        run: async () =>
          show(
            await manager.prepare(
              "replace",
              await actions.proposals("replace"),
            ),
          ),
      },
    ]),
    card("Application history", [
      {
        title: "Previous tag operations",
        description: "Review, recover, export snapshots and undo changes",
        run: history,
      },
    ]),
    card(
      "Remove tags",
      [
        {
          title: "Remove Auto-Tagger tags",
          description: "Preserve unrelated, pre-existing and unverified tags",
          run: async () =>
            show(await manager.prepare("remove_generated", fromSelection())),
        },
        {
          title: "Clear selected publications",
          description:
            "Bibliographic publications only; choose exact tags to preserve",
          run: async () =>
            show(await manager.prepare("clear_selected", fromSelection())),
        },
        {
          title: "Clear all library tags",
          description:
            "Explicit library selection, verified recovery snapshot and typed confirmation",
          danger: true,
          run: () =>
            chooseLibrary("Clear all tags in one library", async (id) => {
              const library = manager.api.libraries().find((l) => l.id === id)!;
              const publications = await manager.api.publications(id);
              await show(
                await manager.prepare(
                  "clear_library",
                  publications.map((publication) => ({ publication })),
                  { library },
                ),
              );
            }),
        },
      ],
      true,
    ),
    node(
      "p",
      "Bulk removal requires confirmation and creates a verified recovery snapshot.",
      "metadata",
    ),
    progress,
    cancellation,
    notice,
    detail,
    button("Close", close),
  );
  refresh();
  if (actions.initialOperation) await show(actions.initialOperation);
  return { close };
}
