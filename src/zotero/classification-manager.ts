import { processingPresentation } from "../classification/presentation.ts";
import { canInspectComparison } from "../comparison/model.ts";
import {
  renderComparisonPanel,
  type ComparisonActions,
} from "./comparison-panel.ts";
import type { Batch, BatchEntry, BatchQueue, BatchStorage } from "../batch.ts";
import { historySummary, type HistorySummary } from "../history/records.ts";
import type { PromptService } from "./api.ts";
import {
  attentionReason,
  duration,
  entryKey,
  historyMatches,
  historyVocabulary,
  isApplied,
  jobDescription,
  overview,
  proposedCount,
  resultMatches,
  stateLabel,
  summaryState,
  vocabularyLabel,
  type ResultFilter,
} from "../manager/model.ts";

export interface BatchActions {
  bulkApplicationKeys?(): string[] | undefined;
  acceptAllApply?(progress: (text: string) => void): Promise<void>;
  undoAllApply?(progress: (text: string) => void): Promise<void>;
  anotherModel?(entries: BatchEntry[]): Promise<void>;
  compare?(entries?: BatchEntry[]): Promise<void>;
  manage?(entries: BatchEntry[]): Promise<void>;
  accept?(entries: BatchEntry[]): Promise<void>;
  reclassify?(entries: BatchEntry[]): Promise<void>;
  resume?(retry?: boolean): Promise<void>;
  cancel?(): Promise<void>;
  review(entry: BatchEntry): Promise<void>;
  apply(entries: BatchEntry[]): Promise<void>;
  export(
    entries: BatchEntry[],
    format?: "compact" | "full" | "share-safe",
    scope?: import("../compact-report.ts").DiagnosticScope,
  ): Promise<void>;
  applicationState?(entry: BatchEntry): BatchEntry["applicationState"];
}
export interface ManagerJob {
  batch: Batch;
  queue?: BatchQueue;
  actions: BatchActions;
  running?(): boolean;
  live?: {
    stage?: string;
    requests?: number;
    requestLimit?: number;
    embeddings?: string;
  };
}
export interface ManagerOptions {
  comparisons?: ComparisonActions;
  statistics?(): Promise<void>;
  rootURI: string;
  storage?: BatchStorage;
  prompt?: PromptService;
  load?(id: string): Promise<ManagerJob>;
  onOpen?(id: string): Promise<void>;
  active?(): ManagerJob | undefined;
  tags?(): Promise<void>;
  tagIssue?(): string | undefined;
  applicationRevision?(): number;
  applicationState?(
    entry: HistorySummary["entries"][number],
    jobID: string,
  ): BatchEntry["applicationState"];
}
type View = "current" | "queue" | "history" | "results" | "comparison";
const PAGE = 50,
  JOB_PAGE = 20;

/** One modeless window per command owner. Window lifetime never owns the worker.
 * Only summaries and the active/one inspected job are retained by this UI. */
export class ClassificationManager {
  private bulkBusy = new Set<string>();
  private bulkProgress = new Map<string, string>();
  private window?: Window;
  private document?: Document;
  private root?: HTMLElement;
  private body?: HTMLElement;
  private notice?: HTMLElement;
  private navigation: HTMLButtonElement[] = [];
  private view: View = "current";
  private current?: ManagerJob;
  private inspected?: ManagerJob;
  private readonly selections = new Map<string, Set<string>>();
  private summaries: HistorySummary[] = [];
  private summaryVersion = 0;
  private filteredSignature = "";
  private filteredJobs: HistorySummary[] = [];
  private readonly applicationLabels = new WeakMap<
    HistorySummary,
    { revision: number; text: string }
  >();
  private dirty = true;
  private summaryRead?: Promise<void>;
  private opening?: Promise<void>;
  private unsubscribe?: () => void;
  private timer?: ReturnType<typeof setInterval>;
  private throttle?: ReturnType<typeof setTimeout>;
  private lastPaint = 0;
  private revision = 0;
  private page = 0;
  private jobPage = 0;
  private filter: ResultFilter = "all";
  private query = "";
  private jobQuery = "";
  private searchTimer?: ReturnType<typeof setTimeout>;
  constructor(private readonly options: ManagerOptions) {}
  get isOpen() {
    return !!this.window && !this.window.closed;
  }
  attach(job: ManagerJob, focus = true) {
    if (focus || !this.current) this.current = job;
    this.inspected = job;
    this.selections.clear(); // bounded to the inspected job
    this.page = 0;
    this.query = "";
    this.filter = "all";
    if (focus) this.view = "current";
    this.refresh();
  }
  private comparisonInitial?: { original: string; scope?: string[] };
  private async mountComparison() {
    if (!this.options.comparisons || !this.body)
      throw new Error("Comparison storage is unavailable.");
    this.body.dataset.view = "comparison";
    const panel = this.node("section");
    this.body.replaceChildren(panel);
    await renderComparisonPanel(
      panel,
      this.options.comparisons,
      this.comparisonInitial,
    );
  }
  async compare(parent: Window, original?: string, scope?: string[]) {
    await this.open(parent);
    this.view = "comparison";
    this.comparisonInitial = original ? { original, scope } : undefined;
    await this.mountComparison();
  }
  async open(parent: Window, view?: View) {
    if (view) this.view = view;
    if (this.isOpen) {
      this.window?.focus?.();
      this.render();
      return;
    }
    if (this.opening) {
      await this.opening;
      return;
    }
    this.opening = this.create(parent).finally(() => {
      this.opening = undefined;
    });
    await this.opening;
  }
  close() {
    const window = this.window;
    this.dispose();
    window?.close();
  }
  private dispose() {
    if (this.timer) clearInterval(this.timer);
    if (this.throttle) clearTimeout(this.throttle);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.timer = undefined;
    this.throttle = undefined;
    this.window = undefined;
    this.body = undefined;
    this.notice = undefined;
    this.tableBody = undefined;
    this.resultCount = undefined;
    this.resultPager = undefined;
    this.selectedCount = undefined;
    this.jobsElement = undefined;
    this.navigation = [];
    this.root = undefined;
    this.document = undefined;
    this.revision++;
  }
  private async create(parent: Window) {
    const window = (
      parent as Window & {
        openDialog(url: string, name: string, features: string): Window;
      }
    ).openDialog(
      this.options.rootURI + "content/review.xhtml",
      "",
      "chrome,titlebar,close,centerscreen,resizable,dialog=no,width=1020,height=820",
    );
    if (!window) throw new Error("Classification Manager could not open.");
    await new Promise<void>((resolve, reject) => {
      const began = Date.now(),
        timer = setInterval(() => {
          if (window.closed || Date.now() - began > 10000) {
            clearInterval(timer);
            reject(new Error("Classification Manager did not load."));
          } else if (window.document.getElementById("review-root")) {
            clearInterval(timer);
            resolve();
          }
        }, 25);
    });
    this.window = window;
    this.document = window.document;
    window.document.title =
      "Classification Manager — History Zotero Auto-Tagger";
    this.root = window.document.getElementById("review-root")!;
    this.root.className = "classification-manager";
    this.root.setAttribute("aria-label", "Classification Manager");
    const header = this.node("header", "", "cm-header"),
      nav = this.node("nav", "", "cm-tabs");
    nav.setAttribute("aria-label", "Classification Manager navigation");
    this.navigation = (
      [
        ["Current Job", "current"],
        ["Queue", "queue"],
        ["History", "history"],
      ] as const
    ).map(([label, view]) => {
      const button = this.button(label, async () => {
        this.view = view;
        this.revision++;
        this.render();
      });
      button.addEventListener("keydown", (event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
          return;
        event.preventDefault();
        const index = this.navigation.indexOf(button);
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? 2
              : (index + (event.key === "ArrowRight" ? 1 : 2)) % 3;
        this.navigation[next]!.focus();
        this.navigation[next]!.click();
      });
      nav.append(button);
      return button;
    });
    const utilities = this.node("div", "", "cm-utilities");
    if (this.options.comparisons)
      utilities.append(
        this.button("Compare saved classifications…", () =>
          this.compare(parent),
        ),
      );
    if (this.options.statistics)
      utilities.append(
        this.button("Classification Statistics…", this.options.statistics),
      );
    if (this.options.tags)
      utilities.append(this.button("Tag Management…", this.options.tags));
    utilities.append(this.button("Close", async () => this.close()));
    header.append(this.node("h1", "Classification Manager"), utilities, nav);
    this.notice = this.node("p", "", "cm-notice");
    this.notice.setAttribute("role", "status");
    this.body = this.node("section");
    this.root.replaceChildren(header, this.notice, this.body);
    window.addEventListener("unload", () => this.dispose(), { once: true });
    this.unsubscribe = this.options.storage?.subscribe?.(() => {
      this.dirty = true;
      this.refresh();
    });
    this.timer = setInterval(() => this.refresh(), 1000);
    this.dirty = true;
    if (["queue", "history"].includes(this.view)) {
      try {
        await this.readSummaries();
      } catch (error) {
        this.notice!.textContent =
          error instanceof Error ? error.message : "Saved jobs unavailable.";
      }
      this.renderJobs(true);
    }
    this.render();
  }
  private node<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    text = "",
    className = "",
  ): HTMLElementTagNameMap[K] {
    const node = this.document!.createElementNS(
      "http://www.w3.org/1999/xhtml",
      tag,
    ) as HTMLElementTagNameMap[K];
    node.textContent = text;
    node.className = className;
    return node;
  }
  private button(
    label: string,
    action: () => void | Promise<void>,
    disabled = false,
  ) {
    const button = this.node("button", label);
    button.dataset.cmFocus = label;
    button.disabled = disabled;
    button.addEventListener("click", async () => {
      if (button.disabled) return;
      button.disabled = true;
      try {
        await action();
      } catch (error) {
        if (this.notice)
          this.notice.textContent =
            error instanceof Error
              ? error.message
              : "Operation failed; saved results were preserved.";
      } finally {
        button.disabled = false;
        this.refresh();
      }
    });
    return button;
  }
  message(text: string) {
    if (this.notice) this.notice.textContent = text;
  }
  refresh() {
    if (!this.isOpen) return;
    if (this.throttle) return;
    const delay = Math.max(0, 250 - (Date.now() - this.lastPaint));
    this.throttle = setTimeout(() => {
      this.throttle = undefined;
      this.render();
    }, delay);
  }
  private liveJob() {
    return this.options.active?.() ?? this.current;
  }
  private render() {
    if (!this.body || !this.isOpen) return;
    this.lastPaint = Date.now();
    this.navigation.forEach((button, index) =>
      button.setAttribute(
        "aria-current",
        ["current", "queue", "history"][index] ===
          (this.view === "results" ? "history" : this.view)
          ? "page"
          : "false",
      ),
    );
    // Keep search focus and row selection stable during background ticks.
    if (this.view === "comparison") {
      if (this.body.dataset.view !== "comparison")
        void this.mountComparison().catch((error) =>
          this.message(
            error instanceof Error ? error.message : "Comparison unavailable.",
          ),
        );
      return;
    }
    if (this.view === "current") this.renderCurrent();
    else if (this.view === "results") this.renderResults(false);
    else
      void this.readSummaries()
        .then(() => {
          if (this.body && ["queue", "history"].includes(this.view))
            this.renderJobs(false);
        })
        .catch((error) => {
          if (this.body && ["queue", "history"].includes(this.view))
            this.renderJobs(false);
          if (this.notice)
            this.notice.textContent =
              error instanceof Error
                ? error.message
                : "Saved jobs unavailable.";
        });
  }
  private controls(job: ManagerJob) {
    const { batch, queue, actions } = job,
      bar = this.node("div", "", "cm-actions");
    if (actions.compare)
      bar.append(this.button("Compare this batch…", () => actions.compare!()));
    if (actions.anotherModel)
      bar.append(
        this.button("Classify batch with another model...", () =>
          actions.anotherModel!(batch.entries),
        ),
      );
    if (queue?.active) {
      bar.append(
        this.button(
          queue.paused ? "Resume" : "Pause",
          async () => {
            if (queue.paused) queue.resume();
            else queue.pause();
          },
          queue.stopping,
        ),
      );
      bar.append(
        this.button(
          "Cancel…",
          async () => {
            if (
              this.options.prompt?.confirm?.(
                this.window!,
                "Cancel classification",
                "Cancel the current request and remaining work? Completed results will be preserved.",
              ) ??
              true
            )
              queue.stop(true);
          },
          queue.stopping,
        ),
      );
    } else if (job.running?.() && actions.cancel) {
      bar.append(this.button("Cancel…", () => actions.cancel!()));
    } else if (batch.queue) {
      if (actions.resume && batch.entries.some((e) => e.status === "Queued"))
        bar.append(
          this.button(
            batch.queue.state === "interrupted"
              ? "Recover interrupted job"
              : "Resume saved job",
            () => actions.resume?.(),
          ),
        );
      if (
        actions.resume &&
        batch.entries.some(
          (e) =>
            ["Failed", "Incomplete", "Canceled or not processed"].includes(
              e.status,
            ) || e.infrastructureFailure,
        )
      )
        bar.append(
          this.button("Retry failed publications", () =>
            actions.resume?.(true),
          ),
        );
      if (!batch.finished && actions.cancel)
        bar.append(
          this.button("Cancel remaining work…", async () => {
            if (
              this.options.prompt?.confirm?.(
                this.window!,
                "Cancel saved job",
                "Cancel remaining work and preserve completed results?",
              ) ??
              true
            )
              await actions.cancel!();
          }),
        );
    }
    bar.append(
      this.button("View results", () => {
        this.inspected = job;
        this.view = "results";
        this.page = 0;
        this.renderResults(true);
      }),
    );
    return bar;
  }
  private renderCurrent() {
    this.body!.dataset.view = "current";
    const focused = (this.document?.activeElement as HTMLElement | undefined)
      ?.dataset?.cmFocus;
    const job = this.liveJob();
    if (!job) {
      this.body!.replaceChildren(
        this.node("h2", "No current job"),
        this.node(
          "p",
          "Choose publications in Zotero and use Classify with AI, or reopen a saved job from Queue or History.",
        ),
      );
      return;
    }
    const { batch } = job,
      m = overview(batch),
      panel = this.node("article", "", "cm-overview");
    const heading = this.node("div", "", "cm-job-heading");
    heading.append(
      this.node("h2", jobDescription(batch)),
      this.node(
        "span",
        job.queue?.stopping
          ? "Cancelling current request"
          : job.queue?.active && job.queue.paused && m.current
            ? "Pausing after current publication"
            : stateLabel(m.state),
        `cm-badge cm-${m.state}`,
      ),
    );
    panel.append(heading);
    const keys = job.actions.bulkApplicationKeys?.();
    const applicationKeys = keys ? new Set(keys) : undefined;
    const bulkApplied = batch.entries.filter(
      (e) =>
        e.proposal &&
        e.proposal.result.assignedTermIds.length > 0 &&
        !(e.review?.complete && !e.review.acceptedTermIds.length) &&
        e.metadata &&
        !attentionReason(e) &&
        !e.history?.outdated &&
        (!applicationKeys || applicationKeys.has(`${e.libraryID}:${e.key}`)),
    );
    const applied =
      bulkApplied.length > 0 &&
      bulkApplied.every(
        (e) =>
          (job.actions.applicationState?.(e) ?? e.applicationState) ===
          "Applied",
      );
    const processing =
      !!job.running?.() ||
      !!job.queue?.active ||
      m.running > 0 ||
      !batch.finished ||
      this.bulkBusy.has(batch.id);
    const ready =
      !processing &&
      bulkApplied.length > 0 &&
      !!job.actions.acceptAllApply &&
      !applied;
    const apply = this.button(
      "Accept All & Apply Tags",
      async () => {
        if (!ready || this.bulkBusy.has(batch.id)) return;
        this.bulkBusy.add(batch.id);
        const progress = (text: string) => {
          this.bulkProgress.set(batch.id, text);
          this.refresh();
        };
        this.renderCurrent();
        try {
          await job.actions.acceptAllApply!(progress);
        } finally {
          this.bulkBusy.delete(batch.id);
          this.refresh();
        }
      },
      !ready,
    );
    apply.className = ready ? "cm-bulk-apply cm-bulk-ready" : "cm-bulk-apply";
    panel.append(apply);
    if (applied) {
      panel.append(this.node("strong", "Tags Applied", "cm-success"));
      if (job.actions.undoAllApply)
        panel.append(
          this.button(
            "Undo batch tag application…",
            async () => {
              if (this.bulkBusy.has(batch.id)) return;
              this.bulkBusy.add(batch.id);
              try {
                await job.actions.undoAllApply!((text) => {
                  this.bulkProgress.set(batch.id, text);
                  this.refresh();
                });
              } finally {
                this.bulkBusy.delete(batch.id);
                this.refresh();
              }
            },
            processing,
          ),
        );
      else if (this.options.tags)
        panel.append(
          this.button("Undo / Tag Application History…", this.options.tags),
        );
    }
    const bulkMessage = this.bulkProgress.get(batch.id);
    if (bulkMessage) {
      const status = this.node("p", bulkMessage);
      status.setAttribute("role", "status");
      panel.append(status);
    }
    const progressLine = this.node("div", "", "cm-progress-line");
    progressLine.append(
      this.node(
        "strong",
        `${m.done.toLocaleString()} / ${m.total.toLocaleString()}`,
      ),
      this.node("span", `${m.percent}%`),
    );
    const progress = this.node("progress");
    progress.max = Math.max(1, m.total);
    progress.value = m.done;
    progress.setAttribute(
      "aria-label",
      "Publications completed, failed or skipped",
    );
    panel.append(progressLine, progress);
    const metric = (label: string, value: string, color = "") => {
      const cell = this.node("div", "", color);
      cell.append(this.node("span", label), this.node("strong", value));
      return cell;
    };
    const time = this.node("div", "", "cm-metrics");
    time.append(
      metric("Processing time", duration(m.activeMs)),
      metric(
        "Estimated remaining",
        m.etaMs === undefined &&
          ["paused", "interrupted", "cancelled"].includes(m.state)
          ? "Unavailable while stopped"
          : duration(m.etaMs),
      ),
      metric("Average per publication", duration(m.averageMs)),
    );
    const counts = this.node("div", "", "cm-metrics cm-counts");
    counts.append(
      metric("Successful", m.successful.toLocaleString(), "cm-success"),
      metric(
        "Need attention",
        m.attention.toLocaleString(),
        m.attention ? "cm-attention" : "",
      ),
      metric("Remaining", m.remaining.toLocaleString()),
    );
    panel.append(
      time,
      counts,
      this.node(
        "p",
        `${m.processed} processed · ${m.notices} successful with informational notices · ${m.partial} partial · ${m.failed} failed · ${m.skipped} skipped · ${m.pending} pending · ${m.running} processing${m.unprocessed ? ` · ${m.unprocessed} cancelled/unprocessed` : ""}`,
        "cm-secondary",
      ),
    );
    const current = this.node("section", "", "cm-current");
    current.setAttribute("aria-live", "polite");
    current.append(
      this.node(
        "span",
        m.current
          ? "Currently processing"
          : batch.finished
            ? "Batch completion summary"
            : "Current publication",
      ),
      this.node(
        "strong",
        m.current?.title ?? (batch.finished ? "Results are ready" : "None"),
      ),
    );
    if (m.current)
      current.append(
        this.node(
          "p",
          `${job.live?.stage ?? "Processing publication"}${job.live?.requests ? ` · Request ${job.live.requests}${job.live.requestLimit ? ` of at most ${job.live.requestLimit}` : ""}` : ""}`,
        ),
      );
    if (job.live?.embeddings && m.current)
      current.append(this.node("p", job.live.embeddings, "cm-secondary"));
    if (batch.queue?.reason)
      current.append(this.node("p", batch.queue.reason, "cm-attention"));
    panel.append(current, this.controls(job));
    const tagIssue = this.options.tagIssue?.();
    if (tagIssue) {
      const alert = this.node("aside", "", "cm-tag-issue");
      alert.setAttribute("role", "status");
      alert.append(this.node("p", tagIssue, "cm-attention"));
      if (this.options.tags)
        alert.append(
          this.button("Tag Application History…", this.options.tags),
        );
      panel.append(alert);
    }
    if (
      batch.finished ||
      ["paused", "interrupted", "cancelled"].includes(m.state)
    ) {
      const completion = this.node("div", "", "cm-completion");
      completion.append(
        this.node(
          "p",
          `${m.total} selected · ${m.assignments.toLocaleString()} proposed tag assignments${m.embeddingKnown ? ` · ${m.reused.toLocaleString()} document inputs reused, ${m.embedded.toLocaleString()} embedded` : ""}`,
        ),
      );
      completion.append(
        this.button("Review significant failures", () => {
          this.inspected = job;
          this.view = "results";
          this.filter = "attention";
          this.page = 0;
          this.renderResults(true);
        }),
        this.button("Apply accepted classifications to entire batch…", () =>
          job.actions.apply(batch.entries),
        ),
        this.button("Export Classification History / reports…", () =>
          job.actions.export(batch.entries),
        ),
      );
      completion.append(
        this.node(
          "p",
          "Compact/full developer reports may contain private research material. Review share-safe reports before posting.",
        ),
        this.button("Export Share-Safe Support Diagnostics…", () =>
          job.actions.export(batch.entries, "share-safe", "batch"),
        ),
        this.button("Export Compact Diagnostics…", () =>
          job.actions.export(batch.entries, "compact", "batch"),
        ),
        this.button("Export Full Developer Diagnostics…", () =>
          job.actions.export(batch.entries, "full"),
        ),
      );
      panel.append(completion);
    }
    panel.append(
      this.node(
        "p",
        `Model: ${batch.queue?.snapshot.inference.modelIdentifier ?? batch.configuration?.inference.modelIdentifier ?? batch.entries.find((e) => e.proposal)?.proposal?.model ?? "Not recorded"} · Vocabulary: ${vocabularyLabel(batch)}`,
        "cm-secondary",
      ),
      this.node(
        "p",
        `Wall time since creation: ${duration(m.wallMs)}`,
        "cm-secondary",
      ),
    );
    panel.append(
      this.node(
        "footer",
        batch.queue?.state === "interrupted"
          ? "Interrupted · reopen saved results before resuming to reconcile the last durable checkpoint."
          : batch.queue
            ? "Progress saved locally. Saved jobs can be resumed after restarting Zotero."
            : "Saved classification history. Restart resumption is available for persistent batch jobs.",
        "cm-durability",
      ),
    );
    this.body!.replaceChildren(panel);
    if (focused) {
      const buttons = Array.from(panel.querySelectorAll("button"));
      const next =
        buttons.find((button) => button.dataset.cmFocus === focused) ??
        (["Pause", "Resume"].includes(focused)
          ? buttons.find((button) =>
              ["Pause", "Resume"].includes(button.textContent ?? ""),
            )
          : undefined);
      next?.focus?.();
    }
  }
  private async readSummaries() {
    if (!this.dirty) return;
    if (this.summaryRead) return this.summaryRead;
    this.dirty = false;
    this.summaryRead = (async () => {
      this.summaries = (await this.options.storage?.summaries?.()) ?? [];
      this.summaryVersion++;
    })().finally(() => {
      this.summaryRead = undefined;
    });
    return this.summaryRead;
  }
  private async openJob(id: string, results: boolean) {
    if (!this.options.load && this.options.onOpen) {
      await this.options.onOpen(id);
      return;
    }
    const revision = ++this.revision,
      active = this.options.active?.();
    const job =
      active?.batch.id === id
        ? active
        : this.inspected?.batch.id === id
          ? this.inspected
          : await this.options.load?.(id);
    if (!job) throw new Error("Saved job is unavailable.");
    if (revision !== this.revision || !this.isOpen) return;
    this.inspected = job;
    const legacy = this.summaries.findIndex(
      (summary) => summary.id === id && summary.legacy,
    );
    if (legacy >= 0) {
      this.summaries[legacy] = historySummary(
        job.batch,
        this.summaries[legacy]!.diagnostics,
      );
      this.summaryVersion++;
    }
    this.selections.clear();
    this.page = 0;
    if (!results) {
      this.current = this.options.active?.() ?? job;
      this.view = "current";
      this.renderCurrent();
    } else {
      this.view = "results";
      this.renderResults(true);
    }
  }
  private renderJobs(force: boolean) {
    const signature = `jobs-${this.view}`;
    if (!force && this.body!.dataset.view === signature) {
      this.updateJobList();
      return;
    }
    this.body!.dataset.view = signature;
    const search = this.node("input");
    search.type = "search";
    search.value = this.jobQuery;
    search.placeholder = "Search jobs, titles, models or vocabularies";
    search.setAttribute("aria-label", "Search saved jobs");
    search.addEventListener("input", () => {
      this.jobQuery = search.value;
      this.jobPage = 0;
      this.updateJobList();
    });
    const tools = this.node("div", "", "cm-actions");
    tools.append(
      this.button("Refresh saved jobs", async () => {
        this.dirty = true;
        await this.readSummaries();
        this.updateJobList();
      }),
    );
    if (this.options.tags)
      tools.append(this.button("Tag Application History…", this.options.tags));
    if (this.options.storage?.clear)
      tools.append(
        this.button("Clear history…", async () => {
          if (
            this.summaries.some((j) => !j.finished) ||
            this.options.active?.()
          )
            throw new Error(
              "Wait until all jobs finish before clearing history.",
            );
          if (
            this.options.prompt?.confirm?.(
              this.window!,
              "Clear classification history",
              "Delete saved classification histories and diagnostics? Tag-operation recovery and applied tags are preserved.",
            )
          ) {
            await this.options.storage!.clear!();
            this.dirty = true;
            await this.readSummaries();
            this.updateJobList();
          }
        }),
      );
    const list = this.node("div");
    list.dataset.role = "jobs";
    this.body!.replaceChildren(
      this.node(
        "h2",
        this.view === "queue" ? "Queue" : "Classification History",
      ),
      this.node(
        "p",
        this.view === "queue"
          ? "One classification worker. Saved jobs resume only when requested."
          : "Reopen results to review, apply accepted tags, retry failures or export reports.",
        "cm-secondary",
      ),
      search,
      tools,
      list,
    );
    this.updateJobList();
  }
  private jobsElement?: HTMLElement;
  private updateJobList() {
    // Keep the reference explicitly; no document-wide searches or detailed loads.
    const children = this.body?.children;
    this.jobsElement = children?.[children.length - 1] as
      | HTMLElement
      | undefined;
    if (!this.jobsElement) return;
    const signature = `${this.summaryVersion}:${this.view}:${this.jobQuery}`;
    if (signature !== this.filteredSignature) {
      this.filteredSignature = signature;
      this.filteredJobs = this.summaries
        .filter((j) => historyMatches(j, this.jobQuery))
        .filter((j) => this.view === "queue" || j.finished)
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    }
    const jobs = this.filteredJobs;
    const pages = Math.max(1, Math.ceil(jobs.length / JOB_PAGE));
    this.jobPage = Math.min(this.jobPage, pages - 1);
    this.jobsElement.replaceChildren();
    for (const summary of jobs.slice(
      this.jobPage * JOB_PAGE,
      (this.jobPage + 1) * JOB_PAGE,
    )) {
      const row = this.node("article", "", "cm-job-card"),
        active = this.options.active?.();
      const state =
        active?.batch.id === summary.id
          ? overview(active.batch).state
          : summaryState(summary);
      const revision = this.options.applicationRevision?.() ?? 0;
      let projected = this.applicationLabels.get(summary);
      if (!projected || projected.revision !== revision) {
        const applications = summary.entries.map((e) =>
          this.options.applicationState?.(e, summary.id),
        );
        const applied = applications.filter((s) => s === "Applied").length,
          removed = applications.filter(
            (s) => s === "Undone or removed" || s === "Replaced",
          ).length,
          partial = applications.filter(
            (s) => s === "Partially applied",
          ).length;
        const app = applications.some(Boolean)
          ? `${applied} applied · ${partial} partially applied · ${removed} replaced/removed`
          : `${summary.entries.filter((e) => e.applied > 0 || e.applicationConfirmed).length} recorded applied (open results for current state)`;
        projected = { revision, text: app };
        this.applicationLabels.set(summary, projected);
      }
      const app = projected.text;
      row.append(
        this.node(
          "h3",
          `${summary.timestamp ? new Date(summary.timestamp).toLocaleString() : "Legacy job"} · ${summary.legacy && !summary.entries.length ? "Publication count not indexed" : `${summary.entries.length} publications`}`,
        ),
        this.node("span", stateLabel(state), `cm-badge cm-${state}`),
        this.node(
          "p",
          `${summary.model} · ${historyVocabulary(summary)} · ${duration(active?.batch.id === summary.id ? overview(active.batch).activeMs : summary.elapsedMs)}`,
          "cm-secondary",
        ),
        this.node("p", `Tags: ${app}`, "cm-secondary"),
      );
      const notices = summary.entries.filter(
        (e) =>
          e.presentation?.status === "Completed with informational notices",
      ).length;
      const successful = summary.entries.filter(
        (e) =>
          e.presentation?.status === "Successful classification" ||
          e.presentation?.status === "Completed with informational notices",
      ).length;
      if (summary.entries.some((e) => e.presentation))
        row.append(
          this.node(
            "p",
            `${successful} successful · ${notices} with informational notices`,
            "cm-secondary",
          ),
        );
      const reasons = [
        ...new Set(
          summary.entries.flatMap((e) =>
            e.presentation?.attentionReason
              ? [e.presentation.attentionReason]
              : [],
          ),
        ),
      ];
      for (const reason of reasons.slice(0, 3))
        row.append(
          this.node("p", "Needs Attention: " + reason, "cm-secondary"),
        );
      if (reasons.length > 3)
        row.append(
          this.node(
            "p",
            "More attention reasons are available in Open results.",
            "cm-secondary",
          ),
        );
      const actions = this.node("div", "", "cm-actions");
      actions.append(
        this.button("Open results", () => this.openJob(summary.id, true)),
      );
      if (!summary.finished)
        actions.append(
          this.button(
            state === "interrupted" ? "Recover job…" : "Manage job",
            () => this.openJob(summary.id, false),
          ),
        );
      if (
        summary.queueState &&
        summary.entries.some((e) =>
          ["Failed", "Incomplete", "Canceled or not processed"].includes(
            e.status,
          ),
        )
      )
        actions.append(
          this.button("Review / retry failures", async () => {
            await this.openJob(summary.id, true);
            this.filter = "attention";
            this.renderResults(true);
          }),
        );
      if (this.options.storage?.delete)
        actions.append(
          this.button("Delete history record…", async () => {
            if (
              !summary.finished ||
              this.options.active?.()?.batch.id === summary.id
            )
              throw new Error("Wait until this job finishes.");
            if (
              this.options.prompt?.confirm?.(
                this.window!,
                "Delete classification history",
                "Delete this classification history and diagnostics? Tag operation history and applied tags are preserved.",
              )
            ) {
              await this.options.storage!.delete!(summary.id);
              if (this.current?.batch.id === summary.id)
                this.current = undefined;
              if (this.inspected?.batch.id === summary.id)
                this.inspected = undefined;
              this.selections.delete(summary.id);
              this.dirty = true;
              await this.readSummaries();
              this.updateJobList();
            }
          }),
        );
      row.append(actions);
      if (this.options.comparisons && canInspectComparison(summary))
        row.append(
          this.button("Compare saved job…", () =>
            this.compare(this.window!, summary.id),
          ),
        );
      this.jobsElement.append(row);
    }
    if (!jobs.length)
      this.jobsElement.append(this.node("p", "No matching saved jobs."));
    const paging = this.node("div", "", "cm-actions");
    paging.append(
      this.button(
        "Previous jobs",
        () => {
          this.jobPage--;
          this.updateJobList();
        },
        this.jobPage === 0,
      ),
      this.node(
        "span",
        `Page ${this.jobPage + 1} of ${pages} · ${jobs.length} jobs`,
      ),
      this.button(
        "Next jobs",
        () => {
          this.jobPage++;
          this.updateJobList();
        },
        this.jobPage + 1 >= pages,
      ),
    );
    this.jobsElement.append(paging);
  }
  private rowsSignature = "";
  private tableBody?: HTMLElement;
  private resultCount?: HTMLElement;
  private resultPager?: HTMLElement;
  private selectedCount?: HTMLElement;
  private renderResults(force: boolean) {
    const job = this.inspected ?? this.liveJob();
    if (!job || !this.body) return;
    this.inspected = job;
    const signature = `results-${job.batch.id}`;
    if (!force && this.body.dataset.view === signature) {
      this.updateRows();
      return;
    }
    this.body.dataset.view = signature;
    this.rowsSignature = "";
    const search = this.node("input");
    search.type = "search";
    search.value = this.query;
    search.placeholder = "Search title or creator";
    search.setAttribute("aria-label", "Search publication titles and creators");
    search.addEventListener("input", () => {
      if (this.searchTimer) clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => {
        this.query = search.value;
        this.page = 0;
        this.updateRows();
      }, 150);
    });
    const filter = this.node("select");
    filter.setAttribute("aria-label", "Filter publication results");
    for (const [value, label] of [
      ["all", "All publications"],
      ["successful", "Successful"],
      ["attention", "Need attention"],
      ["failed", "Failed"],
      ["unapplied", "Unapplied classifications"],
      ["applied", "Applied classifications"],
    ]) {
      const option = this.node("option", label);
      option.value = value!;
      filter.append(option);
    }
    filter.value = this.filter;
    filter.addEventListener("change", () => {
      this.filter = filter.value as ResultFilter;
      this.page = 0;
      this.updateRows();
    });
    const actions = this.node("div", "", "cm-actions");
    const chosen = () =>
      job.batch.entries.filter((e) => this.selection(job).has(entryKey(e)));
    const requireSelection = () => {
      const entries = chosen();
      if (!entries.length) throw new Error("Select publications first.");
      return entries;
    };
    actions.append(
      this.button("Select all matching", () => {
        for (const e of this.matches(job)) this.selection(job).add(entryKey(e));
        this.updateRows();
      }),
      this.button("Clear selection", () => {
        this.selection(job).clear();
        this.updateRows();
      }),
    );
    if (job.actions.accept)
      actions.append(
        this.button("Accept valid proposals…", () =>
          job.actions.accept!(requireSelection()),
        ),
      );
    actions.append(
      this.button("Apply accepted classifications…", () =>
        job.actions.apply(requireSelection()),
      ),
      this.button("Review selected results", async () => {
        const entries = requireSelection();
        if (entries.length !== 1)
          throw new Error(
            "Select one publication for detailed review. Use bulk acceptance and application for larger selections.",
          );
        const entry = entries[0]!;
        if (entry.proposal) await job.actions.review(entry);
        else if (entry.previousClassification)
          await this.openJob(entry.previousClassification.jobID, true);
        else
          throw new Error(
            attentionReason(entry) ??
              "No classification result is available yet.",
          );
      }),
    );
    actions.append(
      this.button("Export selected results…", () =>
        job.actions.export(requireSelection()),
      ),
      this.button("Export entire batch…", () =>
        job.actions.export(job.batch.entries),
      ),
    );
    actions.append(
      this.node(
        "p",
        "Compact/full developer reports may contain private research material. Review share-safe reports before posting.",
      ),
      this.button("Export Share-Safe Diagnostics — selected…", () =>
        job.actions.export(requireSelection(), "share-safe", "selected"),
      ),
      this.button("Export Share-Safe Diagnostics — entire batch…", () =>
        job.actions.export(job.batch.entries, "share-safe", "batch"),
      ),
      this.button("Export Compact Diagnostics — selected…", () =>
        job.actions.export(requireSelection(), "compact", "selected"),
      ),
      this.button("Export Compact Diagnostics — entire batch…", () =>
        job.actions.export(job.batch.entries, "compact", "batch"),
      ),
      this.button("Export Compact Diagnostics — need attention…", () =>
        job.actions.export(
          job.batch.entries.filter((e) => !!attentionReason(e)),
          "compact",
          "attention",
        ),
      ),
    );
    if (job.actions.compare)
      actions.append(
        this.button("Compare selected saved results…", () =>
          job.actions.compare!(requireSelection()),
        ),
      );
    if (job.actions.anotherModel)
      actions.append(
        this.button("Classify with another model...", () =>
          job.actions.anotherModel!(requireSelection()),
        ),
      );
    if (job.actions.reclassify)
      actions.append(
        this.button("Reclassify selected publications…", () =>
          job.actions.reclassify!(requireSelection()),
        ),
      );
    if (job.actions.manage)
      actions.append(
        this.button("Tag Management…", () =>
          job.actions.manage!(requireSelection()),
        ),
      );
    this.selectedCount = this.node("p", "", "cm-secondary");
    this.selectedCount.setAttribute("aria-live", "polite");
    this.resultCount = this.node("p");
    const table = this.node("table", "", "cm-results"),
      head = this.node("thead"),
      row = this.node("tr");
    for (const label of [
      "Select",
      "Publication / creator",
      "Classification",
      "Proposed tags",
      "Tag application",
      "Operational problem",
    ]) {
      const th = this.node("th", label);
      th.setAttribute("scope", "col");
      row.append(th);
    }
    head.append(row);
    this.tableBody = this.node("tbody");
    table.append(head, this.tableBody);
    const scroll = this.node("div", "", "cm-table-scroll");
    scroll.append(table);
    this.resultPager = this.node("div", "", "cm-actions");
    this.body.replaceChildren(
      this.node("h2", `Results · ${jobDescription(job.batch)}`),
      this.controls(job),
      search,
      filter,
      actions,
      this.selectedCount,
      this.resultCount,
      scroll,
      this.resultPager,
    );
    this.updateRows();
  }
  private selection(job: ManagerJob) {
    let selected = this.selections.get(job.batch.id);
    if (!selected) this.selections.set(job.batch.id, (selected = new Set()));
    return selected;
  }
  private matches(job: ManagerJob) {
    return job.batch.entries.filter((e) => {
      const state = job.actions.applicationState?.(e);
      if (state) e.applicationState = state;
      return resultMatches(e, this.filter, this.query);
    });
  }
  private updateRows() {
    const job = this.inspected;
    if (!job || !this.tableBody || this.view !== "results") return;
    const matches = this.matches(job),
      pages = Math.max(1, Math.ceil(matches.length / PAGE));
    this.page = Math.min(this.page, pages - 1);
    const selected = this.selection(job);
    this.selectedCount!.textContent = `${selected.size} selected across pages`;
    this.resultCount!.textContent = `${matches.length} matching publications · showing ${matches.length ? this.page * PAGE + 1 : 0}–${Math.min(matches.length, (this.page + 1) * PAGE)}`;
    const visible = matches.slice(this.page * PAGE, (this.page + 1) * PAGE);
    const signature = JSON.stringify([
      this.page,
      matches.length,
      selected.size,
      visible.map((e) => [
        entryKey(e),
        e.title,
        e.metadata?.creators,
        e.status,
        proposedCount(e),
        e.applicationState,
        attentionReason(e),
        selected.has(entryKey(e)),
      ]),
    ]);
    if (signature === this.rowsSignature) return;
    this.rowsSignature = signature;
    const focus = this.document?.activeElement as HTMLElement | undefined;
    const focusedRow = focus?.dataset?.cmSelection;
    this.tableBody.replaceChildren();
    for (const e of visible) {
      const row = this.node("tr"),
        checkCell = this.node("td"),
        check = this.node("input");
      check.type = "checkbox";
      check.dataset.cmSelection = entryKey(e);
      check.checked = selected.has(entryKey(e));
      check.setAttribute("aria-label", `Select ${e.title}`);
      check.addEventListener("change", () => {
        if (check.checked) selected.add(entryKey(e));
        else selected.delete(entryKey(e));
        this.selectedCount!.textContent = `${selected.size} selected across pages`;
      });
      checkCell.append(check);
      const title = this.node("td");
      title.append(
        this.button(e.title, async () => {
          if (e.proposal) await job.actions.review(e);
          else if (e.previousClassification)
            await this.openJob(e.previousClassification.jobID, true);
          else
            throw new Error(
              attentionReason(e) ??
                "No classification result is available yet.",
            );
        }),
        this.node(
          "small",
          (Array.isArray(e.metadata?.creators)
            ? e.metadata.creators.join("; ")
            : "") || "Creator not recorded",
        ),
      );
      row.append(
        checkCell,
        title,
        this.node("td", processingPresentation(e).status),
        this.node("td", proposedCount(e).toLocaleString()),
        this.node(
          "td",
          e.applicationState ??
            (isApplied(e) ? "Recorded applied" : "Not applied"),
        ),
        this.node(
          "td",
          attentionReason(e) ??
            (e.applicationState === "Partially applied"
              ? "Tag application is partial; inspect Tag Application History."
              : "—"),
        ),
      );
      this.tableBody.append(row);
    }
    if (focusedRow)
      Array.from(this.tableBody.querySelectorAll("input"))
        .find((input) => input.dataset.cmSelection === focusedRow)
        ?.focus();
    this.resultPager!.replaceChildren(
      this.button(
        "Previous publications",
        () => {
          this.page--;
          this.updateRows();
        },
        this.page === 0,
      ),
      this.node("span", `Page ${this.page + 1} of ${pages}`),
      this.button(
        "Next publications",
        () => {
          this.page++;
          this.updateRows();
        },
        this.page + 1 >= pages,
      ),
    );
  }
}
