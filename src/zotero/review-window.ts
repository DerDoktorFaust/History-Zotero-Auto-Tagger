import { classificationCompletion } from "../classification/completion.ts";
import {
  ClassificationReview,
  type ReviewedProposal,
  type ReviewRow,
} from "../review/state.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import type { PublicationMetadata } from "../classification/evidence.ts";
import type { Proposal } from "../classification/pipeline.ts";

import { tagSummary } from "../review/summary.ts";
import {
  TagApplication,
  formatApplication,
  type ApplicationPlan,
  type ApplicationReceipt,
} from "../application/service.ts";

import {
  proposalDimensions,
  dimensionCoverage,
  dimensionStatus,
} from "../classification/dimensions.ts";

const HTML = "http://www.w3.org/1999/xhtml";
export interface ReviewSurface {
  progress(text: string): void;
  show(
    proposal: Proposal,
    metadata: PublicationMetadata,
    existingTags: readonly string[],
    engine: VocabularyEngine,
    createApplication?: (review: ClassificationReview) => TagApplication,
    retained?: {
      compare?(): Promise<void>;
      manage?(): Promise<void>;
      exportDiagnostics?(): Promise<void>;
      snapshot?: ReviewedProposal;
      changed(snapshot: ReviewedProposal): void;
      applied(
        delta: number,
        labels?: readonly string[],
        action?: "apply" | "undo",
      ): void;
    },
  ): void;
  fail(message: string): void;
  close(): void;
}

/** The window owns one identity-bound review for its entire lifetime. */
export class ReviewView implements ReviewSurface {
  private review?: ClassificationReview;
  private readonly cards = new Map<
    string,
    { element: HTMLElement; state: HTMLElement; group: HTMLElement }
  >();
  private readonly groups = new Map<
    string,
    { element: HTMLElement; count: HTMLElement }
  >();
  private summary?: HTMLElement;
  private notice?: HTMLElement;
  private additions?: HTMLElement;
  private application?: TagApplication;
  private engine?: VocabularyEngine;
  private proposedList?: HTMLElement;
  private proposedCounts?: HTMLElement;
  private uncertainList?: HTMLElement;
  private acceptedList?: HTMLElement;
  private applicationReport?: HTMLElement;
  private applyButton?: HTMLButtonElement;
  private confirmButton?: HTMLButtonElement;
  private undoButton?: HTMLButtonElement;
  private plan?: ApplicationPlan;
  private receipt?: ApplicationReceipt;
  private applied = new Set<string>();
  private operating = false;
  private search = "";
  private pendingOnly = false;
  private retained?: {
    snapshot?: ReviewedProposal;
    changed(snapshot: ReviewedProposal): void;
    applied(
      delta: number,
      labels?: readonly string[],
      action?: "apply" | "undo",
    ): void;
  };
  constructor(
    private readonly document: Document,
    private readonly root: HTMLElement,
    private readonly cancel: () => void,
    private readonly copyTags?: (text: string) => void | Promise<void>,
  ) {
    document.defaultView?.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "w") {
        event.preventDefault();
        this.close();
      }
    });
  }
  private node<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    text?: string,
    className?: string,
  ): HTMLElementTagNameMap[K] {
    const element = this.document.createElementNS(HTML, tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element as HTMLElementTagNameMap[K];
  }
  private button(label: string, action: () => void) {
    const button = this.node("button", label);
    button.type = "button";
    button.addEventListener("click", action);
    return button;
  }
  progress(text: string) {
    if (this.review) return;
    this.root.replaceChildren(
      this.node("h1", "Classification review"),
      this.node("p", text, "loading"),
      this.button("Cancel classification", this.cancel),
      this.button("Close review", () => this.close()),
    );
    this.root.setAttribute("aria-busy", "true");
  }
  fail(message: string) {
    this.root.setAttribute("aria-busy", "false");
    const error = this.node("p", message, "warning");
    error.setAttribute("role", "alert");
    this.root.replaceChildren(
      this.node("h1", "Classification unavailable"),
      error,
      this.node(
        "p",
        "Close this window and use Classify with AI to try again. No tags were applied.",
      ),
      this.button("Close review", () => this.close()),
    );
  }
  close() {
    this.document.defaultView?.close();
  }
  show(
    proposal: Proposal,
    metadata: PublicationMetadata,
    existingTags: readonly string[],
    engine: VocabularyEngine,
    createApplication?: (review: ClassificationReview) => TagApplication,
    retained?: {
      compare?(): Promise<void>;
      manage?(): Promise<void>;
      exportDiagnostics?(): Promise<void>;
      snapshot?: ReviewedProposal;
      changed(snapshot: ReviewedProposal): void;
      applied(
        delta: number,
        labels?: readonly string[],
        action?: "apply" | "undo",
      ): void;
    },
  ) {
    if (this.review)
      throw new Error(
        "A review window cannot be reassigned to another publication.",
      );
    const identity = proposal.result.scholarlyAssessment.publication;
    if (
      metadata.publication.id !== identity.id ||
      metadata.publication.libraryID !== identity.libraryID ||
      metadata.publication.key !== identity.key
    )
      throw new Error(
        "Publication metadata does not match the classification proposal.",
      );
    this.review = new ClassificationReview(
      engine,
      proposal.result,
      existingTags,
    );
    this.retained = retained;
    if (retained?.snapshot) {
      for (const decision of ["rejected", "accepted"] as const)
        for (const d of retained.snapshot.decisions.filter(
          (d) => d.decision === decision,
        ))
          this.review.decide(metadata.publication, [d.termId], d.decision);
    }
    this.engine = engine;
    this.application = createApplication?.(this.review);
    const publication = this.review.original.scholarlyAssessment.publication;
    const decide = (
      ids: string[],
      decision: "accepted" | "rejected" | "pending",
    ) => {
      this.update(this.review!.decide(publication, ids, decision));
    };
    this.root.setAttribute("aria-busy", "false");
    this.root.replaceChildren();
    const header = this.node("header");
    header.append(this.node("h1", metadata.title));
    const creators = metadata.creators.filter((c) =>
      /^(author|editor|bookAuthor):/.test(c),
    );
    header.append(
      this.node(
        "p",
        [
          creators.join("; ") || "No author or editor recorded",
          metadata.publicationDate || "No date",
          metadata.itemType,
        ].join(" · "),
        "metadata",
      ),
    );
    header.append(
      this.node(
        "p",
        classificationCompletion(proposal) === "Incomplete"
          ? "Classification incomplete — inspect processing coverage and diagnostics."
          : classificationCompletion(proposal) ===
              "Completed with unresolved issues"
            ? "Classification requires review — inspect unresolved dimensions and evidence."
            : proposal.warnings.length
              ? "Classification completed with informational notices."
              : "Classification completed.",
        "metadata",
      ),
    );
    this.root.append(header);
    const tagList = this.node("section", undefined, "tag-summary");
    tagList.append(this.node("h2", "Proposed valid tags"));
    this.proposedCounts = this.node("p");
    this.proposedList = this.node("p", undefined, "proposed-labels");
    this.proposedList.setAttribute("data-summary", "valid-tags");
    this.uncertainList = this.node("p", undefined, "warning");
    this.acceptedList = this.node("p");
    tagList.append(
      this.proposedCounts,
      this.proposedList,
      this.button("Copy Tags", () => {
        const text = tagSummary(this.review!, engine).labels.join("\n");
        void Promise.resolve()
          .then(() => {
            if (!this.copyTags)
              throw new Error(
                "Clipboard access is unavailable in this window.",
              );
            return this.copyTags(text);
          })
          .then(
            () => {
              this.notice!.textContent = "Proposed tag list copied.";
            },
            (error: unknown) => {
              this.notice!.textContent =
                error instanceof Error ? error.message : "Could not copy tags.";
            },
          );
      }),
      this.uncertainList,
      this.acceptedList,
    );
    this.applicationReport = this.node(
      "section",
      undefined,
      "application-report",
    );
    this.applicationReport.setAttribute("role", "status");
    this.applicationReport.hidden = true;
    tagList.append(this.applicationReport);
    this.root.append(tagList);
    const dimensions = proposalDimensions(engine, proposal.result.dimensions);
    const coverage = dimensionCoverage(dimensions);
    const coverageBox = this.node("section", undefined, "dimension-coverage");
    coverageBox.setAttribute("data-summary", "dimension-coverage");
    coverageBox.append(
      this.node(
        "h2",
        `${coverage.evaluated} of ${coverage.required} dimensions evaluated`,
      ),
    );
    coverageBox.append(
      this.node(
        "p",
        `${coverage.validated} validated; ${coverage.unresolved} unresolved. ${coverage.complete ? "All required dimension responses validated." : "Incomplete coverage — inspect unresolved dimensions before applying tags."}`,
        coverage.complete ? "metadata" : "warning",
      ),
    );
    if (proposal.adjudication) {
      const c = proposal.adjudication.coverage;
      const line = this.node(
        "p",
        `Candidates: ${c.adjudicated}/${c.admitted} adjudicated (${c.validDecisions} model judgments; ${c.deterministic} deterministic); ${c.missing} missing, ${c.invalid} invalid, ${c.notOffered} not offered; ${c.withheldPositive} positive judgments withheld. Overall: ${c.complete ? "complete" : "incomplete"}.`,
        c.complete ? "metadata" : "warning",
      );
      line.className += " candidate-coverage";
      coverageBox.append(line);
    }
    for (const dimension of dimensions) {
      const partialCalendar =
        dimension.id === "chronology" &&
        proposal.chronology?.status === "partial";
      const line = this.node(
        "p",
        `${engine.vocabulary.facets.find((f) => f.id === dimension.id)!.name}: ${partialCalendar ? "Partially verified" : dimensionStatus(dimension)} — ${dimension.rationale}`,
        dimension.status === "unresolved" || partialCalendar
          ? "warning"
          : "metadata",
      );
      line.dataset.dimension = dimension.id;
      line.dataset.status = dimension.status;
      coverageBox.append(line);
    }
    this.root.append(coverageBox);
    const toolbar = this.node("section", undefined, "toolbar");
    this.summary = this.node("p");
    this.summary.setAttribute("role", "status");
    const controls = this.node("div", undefined, "controls");
    if (retained?.exportDiagnostics)
      controls.append(
        this.node(
          "p",
          "Compact diagnostics may contain private research material.",
        ),
        this.button("Export Compact Diagnostics…", () => {
          void retained.exportDiagnostics!().catch(() => {
            this.notice!.textContent =
              "Compact diagnostics could not be exported. Saved history remains available.";
          });
        }),
      );
    if (retained?.compare)
      controls.append(
        this.button("Compare saved classifications…", () => {
          void retained.compare!();
        }),
      );
    if (retained?.manage)
      controls.append(
        this.button("Tag Management…", () => {
          void retained.manage!();
        }),
      );
    if (this.application) {
      this.applyButton = this.button("Apply Accepted Tags", () => {
        void this.previewApplication();
      });
      this.confirmButton = this.button("Confirm additions", () => {
        void this.applyAccepted();
      });
      this.confirmButton.hidden = true;
      this.undoButton = this.button("Undo tag application", () => {
        void this.undoApplication();
      });
      this.undoButton.disabled = true;
      controls.append(this.applyButton, this.confirmButton, this.undoButton);
    }
    controls.append(
      this.button("Accept all valid", () =>
        this.update(this.review!.acceptAll(publication)),
      ),
      this.button("Reset decisions", () =>
        this.update(this.review!.reset(publication)),
      ),
    );
    const search = this.node("input");
    search.type = "search";
    search.placeholder = "Filter proposed tags";
    search.setAttribute("aria-label", "Filter proposed tags");
    search.addEventListener("input", () => {
      this.search = search.value.toLocaleLowerCase();
      this.filter();
    });
    const pending = this.node("input");
    pending.type = "checkbox";
    pending.addEventListener("change", () => {
      this.pendingOnly = pending.checked;
      this.filter();
    });
    const label = this.node("label");
    label.append(pending, this.node("span", " Pending only"));
    controls.append(
      search,
      label,
      this.button("Close review", () => this.close()),
    );
    this.notice = this.node(
      "p",
      "Review decisions are temporary. Tags change only after confirming the exact additions.",
      "notice",
    );
    this.notice.setAttribute("role", "status");
    toolbar.append(this.summary, controls, this.notice);
    this.root.append(toolbar);
    const existing = this.node("details");
    existing.append(
      this.node(
        "summary",
        `Existing tags (${existingTags.length}) — preserved`,
      ),
    );
    existing.append(
      this.node(
        "p",
        existingTags.length
          ? existingTags.join(" · ")
          : "This publication has no existing tags.",
      ),
    );
    this.root.append(existing);
    const rows = this.review.rows();
    if (!rows.length)
      this.root.append(
        this.node(
          "p",
          "No validated or uncertain tag proposals are available. See diagnostics for classification limitations.",
          "empty",
        ),
      );
    for (const facet of engine.vocabulary.facets) {
      const members = rows.filter((row) => row.facet === facet.id);
      const dimension = dimensions.find((d) => d.id === facet.id)!;
      const group = this.node("details", undefined, "category");
      group.open = false;
      const count = this.node("summary");
      count.dataset.name = `${facet.name} · ${dimensionStatus(dimension)}`;
      group.dataset.dimension = facet.id;
      group.append(count);
      group.append(this.node("p", dimension.rationale));
      for (const issue of dimension.issues)
        group.append(this.node("p", issue, "warning"));
      for (const evidence of dimension.evidence)
        group.append(this.node("p", evidence, "quote"));
      if (dimension.confidence !== undefined)
        group.append(
          this.node("p", `Model-reported confidence: ${dimension.confidence}`),
        );
      const actions = this.node("div", undefined, "controls category-controls");
      actions.append(
        this.button("Accept category", () =>
          this.update(this.review!.category(publication, facet.id, "accepted")),
        ),
        this.button("Reject category", () =>
          this.update(this.review!.category(publication, facet.id, "rejected")),
        ),
      );
      group.append(actions);
      this.groups.set(facet.id, { element: group, count });
      for (const row of members) {
        const card = this.node("article", undefined, "proposal");
        card.dataset.termId = row.termId;
        const line = this.node("div", undefined, "tag-line");
        line.append(this.node("strong", row.label));
        const status = this.node("span", undefined, "badges");
        line.append(status);
        const buttons = this.node("div", undefined, "controls");
        for (const [text, decision] of [
          ["Accept", "accepted"],
          ["Reject", "rejected"],
          ["Reset", "pending"],
        ] as const) {
          const button = this.button(text, () =>
            decide([row.termId], decision),
          );
          button.setAttribute("aria-label", `${text} ${row.label}`);
          button.dataset.decision = decision;
          buttons.append(button);
        }
        line.append(buttons);
        card.append(line);
        card.append(this.evidence(row, engine, proposal));
        group.append(card);
        this.cards.set(row.termId, { element: card, state: status, group });
      }
      this.root.append(group);
    }
    const suggestions =
      this.review.original.scholarlyAssessment.proposedMissingConcepts ?? [];
    const missing = this.node("details");
    missing.append(
      this.node(
        "summary",
        `Suggested vocabulary additions (${suggestions.length})`,
      ),
      this.node(
        "p",
        "For future vocabulary review. These concepts cannot be accepted as tags here.",
      ),
    );
    for (const suggestion of suggestions) {
      const entry = this.node("article");
      entry.append(
        this.node("h3", suggestion.label),
        this.node("p", suggestion.definition ?? "No definition supplied."),
        this.node("p", suggestion.rationale || "No explanation supplied."),
      );
      if (suggestion.proposedFacet)
        entry.append(
          this.node(
            "p",
            `Suggested category: ${engine.vocabulary.facets.find((f) => f.id === suggestion.proposedFacet)?.name ?? suggestion.proposedFacet}`,
          ),
        );
      for (const citation of suggestion.evidence)
        entry.append(this.node("blockquote", citation));
      missing.append(entry);
    }
    this.root.append(missing);
    const additions = this.node("details");
    additions.append(this.node("summary", "Accepted additions"));
    this.additions = this.node("p");
    additions.append(
      this.additions,
      this.node(
        "p",
        "Apply Accepted Tags previews the exact additions. Pending terms are never silently accepted.",
      ),
    );
    this.root.append(additions, this.diagnostics(proposal, engine));
    this.update();
  }
  private evidence(
    row: ReviewRow,
    engine: VocabularyEngine,
    proposal: Proposal,
  ) {
    const details = this.node("details", undefined, "evidence");
    details.append(
      this.node(
        "summary",
        row.origin === "inherited"
          ? "Inheritance details"
          : "Evidence and rationale",
      ),
    );
    details.append(this.node("p", `Vocabulary ID: ${row.termId}`));
    if (row.needsReview)
      details.append(
        this.node(
          "p",
          "Requires additional review: uncertainty, incomplete evidence, or a validation conflict.",
          "warning",
        ),
      );
    for (const warning of proposal.warnings.filter((warning) =>
      warning.includes(row.termId),
    ))
      details.append(this.node("p", warning, "warning"));
    for (const conflict of proposal.result.conflicts.filter(
      (c) => c.termId === row.termId || c.path?.includes(row.termId),
    ))
      details.append(
        this.node(
          "p",
          `${conflict.kind}${conflict.path ? ": " + conflict.path.map((id) => engine.get(id)?.label ?? id).join(" → ") : ""}`,
          "warning",
        ),
      );
    if (row.causedBy.length)
      details.append(
        this.node(
          "p",
          "Included by: " +
            row.causedBy.map((id) => engine.get(id)?.label ?? id).join(", "),
        ),
      );
    for (const assessment of row.assessments) {
      details.append(
        this.node("p", assessment.rationale || "No rationale supplied."),
      );
      for (const evidence of assessment.evidence) {
        const origin = /^M-(?:title|abstract|item-type)-\d+ —/.test(evidence)
          ? "Metadata evidence"
          : /^(?:P\d+|E\d+|ETOC)-\d+ —/.test(evidence)
            ? "Publication text evidence"
            : "Evidence (source not recorded)";
        details.append(
          this.node("p", origin, "metadata"),
          this.node("blockquote", evidence),
        );
      }
    }
    if (
      !row.assessments.some((a) => a.evidence.length) &&
      row.origin !== "inherited"
    )
      details.append(this.node("p", "No supporting excerpts are available."));
    return details;
  }
  private diagnostics(proposal: Proposal, engine: VocabularyEngine) {
    const details = this.node("details", undefined, "diagnostics");
    details.append(this.node("summary", "Classification diagnostics"));
    if (proposal.diagnostics)
      details.append(
        this.node(
          "p",
          "Full developer diagnostics may contain private research material, including source excerpts.",
        ),
        this.button("Copy developer diagnostic JSON", () => {
          void Promise.resolve()
            .then(() => {
              if (!this.copyTags)
                throw new Error("Clipboard access is unavailable.");
              return this.copyTags(
                JSON.stringify(proposal.diagnostics, null, 2),
              );
            })
            .then(
              () => {
                this.notice!.textContent =
                  "Developer diagnostic JSON copied, including source excerpts.";
              },
              (error: unknown) => {
                this.notice!.textContent =
                  error instanceof Error
                    ? error.message
                    : "Could not copy diagnostics.";
              },
            );
        }),
      );
    const inference = proposal.inference;
    const telemetry = [
      `Provider: ${proposal.settings.connectionName ?? "Configured inference"}; model: ${proposal.model}`,
      `Analysis: ${proposal.settings.thorough ? "Thorough" : "Balanced"}; vocabulary: ${proposal.result.vocabularyVersion}`,
      `Total: ${(proposal.timing.totalMs / 1000).toFixed(2)} s; requests: ${inference.requests}`,
      `Server-reported usage (${inference.requestsWithUsage}/${inference.requests} requests): ${inference.requestsWithUsage ? `${inference.reportedInputTokens} input / ${inference.reportedOutputTokens} output tokens` : "unavailable"}`,
      `Extraction: ${proposal.source}; ${proposal.fullExtraction ? "readable document text" : "limited or unavailable text"}; ${(proposal.timing.extractionMs / 1000).toFixed(2)} s`,
      `Document coverage: ${proposal.coverage.usedPassages}/${proposal.coverage.availablePassages} passages; ${proposal.coverage.usedSections}/${proposal.coverage.availableSections} sections`,
      `Dimension validation attempts: ${proposal.dimensional?.validationAttempts ?? "not recorded"}; repairs: ${proposal.dimensional?.repairAttempts ?? "not recorded"}`,
      `Adaptive follow-up requests: ${proposal.followUpRequests ?? "not recorded"}; earlier assessments reconsidered: ${proposal.priorAssessments.length}`,
    ];
    telemetry.push(
      `Server-reported reasoning tokens: ${inference.reportedReasoningTokens ?? "unavailable"}`,
    );
    if (proposal.chronologyInference) {
      const chronology = proposal.chronologyInference;
      telemetry.push(
        `Dedicated chronology: ${chronology.outcome}, ${chronology.requests} requests, ${(chronology.elapsedMs / 1000).toFixed(2)} s.`,
      );
    }
    for (const text of telemetry) details.append(this.node("p", text));
    if (proposal.attachments?.length) {
      details.append(this.node("h3", "Source attachments"));
      for (const file of proposal.attachments)
        details.append(
          this.node(
            "p",
            `${file.attachment.filename ?? file.attachment.title} [${file.attachment.key}]: ${file.status}; ${file.role.role}${file.role.uncertain ? " (uncertain)" : ""}; ${file.eligiblePassages}/${file.passages} attributable passages; cache ${file.embedding?.status ?? "unavailable"}.${file.reason ? " " + file.reason : ""}`,
          ),
        );
    }
    details.append(this.node("h3", "Validation and limitations"));
    for (const warning of proposal.warnings)
      details.append(this.node("p", warning, "warning"));
    for (const conflict of proposal.result.conflicts)
      details.append(
        this.node(
          "p",
          `${conflict.kind}: ${engine.get(conflict.termId)?.label ?? conflict.termId}`,
          "warning",
        ),
      );
    if (proposal.invalidIds.length)
      details.append(
        this.node("p", `Excluded IDs: ${proposal.invalidIds.join(", ")}`),
      );
    const rejected = proposal.result.terms.filter(
      (r) => r.status === "rejected",
    );
    if (rejected.length)
      details.append(
        this.node(
          "p",
          `Classifier-excluded candidates: ${rejected.map((r) => engine.get(r.termId)?.label ?? r.termId).join(", ")}`,
        ),
      );
    if (
      !proposal.warnings.length &&
      !proposal.result.conflicts.length &&
      !proposal.invalidIds.length
    )
      details.append(this.node("p", "No validation warnings recorded."));
    return details;
  }
  private update(message?: string) {
    if (!this.review) return;
    this.plan = undefined;
    if (this.confirmButton) this.confirmButton.hidden = true;
    const list = tagSummary(this.review, this.engine!);
    this.proposedCounts!.textContent = `${list.labels.length} valid proposals · ${list.direct} direct · ${list.inherited} inherited`;
    this.proposedList!.textContent = list.labels.length
      ? list.labels.join(" · ")
      : "No valid proposed tags.";
    this.uncertainList!.textContent = list.uncertain.length
      ? `Uncertain / requires review (not accepted): ${list.uncertain.join(" · ")}`
      : "No unresolved uncertain terms.";
    this.acceptedList!.textContent = `Accepted: ${list.accepted.length ? list.accepted.join(" · ") : "None"}`;
    if (this.applicationReport) {
      this.applicationReport.hidden = !this.receipt;
      if (this.receipt)
        this.applicationReport.textContent = formatApplication(this.receipt);
    }
    if (this.applyButton) this.applyButton.disabled = !list.accepted.length;
    if (this.undoButton) this.undoButton.disabled = !this.application?.canUndo;
    const summary = this.review.summary();
    this.summary!.textContent = `${summary.total} proposed · ${summary.accepted} accepted · ${summary.rejected} rejected · ${summary.pending} pending${!summary.pending && summary.total ? " · Review complete" : ""}`;
    this.notice!.textContent =
      message ??
      "Review decisions are temporary. Tags change only after confirming the exact additions.";
    const rows = this.review.rows();
    for (const row of rows) {
      const card = this.cards.get(row.termId)!;
      card.element.dataset.state = row.decision;
      card.state.textContent = [
        row.origin === "uncertain"
          ? "Direct · uncertain"
          : row.origin === "rejected"
            ? "Required · classifier conflict"
            : row.origin === "direct"
              ? "Direct"
              : "Inherited",
        row.existing ? "Already on item" : "New",
        row.needsReview ? "Needs review" : "",
        this.applied.has(row.label) ? "Successfully applied" : "",
        row.decision,
        row.requiredBy.length ? "Required by accepted tag" : "",
      ]
        .filter(Boolean)
        .join(" · ");
      for (const button of Array.from(
        card.element.querySelectorAll<HTMLButtonElement>(
          "button[data-decision]",
        ),
      ))
        button.setAttribute(
          "aria-pressed",
          String(button.dataset.decision === row.userDecision),
        );
    }
    for (const [id, group] of this.groups) {
      const members = rows.filter((r) => r.facet === id);
      // The category name comes from the original summary, set once below.
      const name = group.count.dataset.name ?? id;
      group.count.textContent = `${name} (${members.length}) · ${members.filter((r) => r.decision === "accepted").length} accepted`;
    }
    const reviewed = this.review.reviewed();
    this.retained?.changed(reviewed);
    this.additions!.textContent = reviewed.additions.length
      ? reviewed.additions.map((a) => a.label).join(" · ")
      : "No new additions accepted.";
    this.filter();
  }
  private async operation(action: () => Promise<void>) {
    if (this.operating || !this.application) return;
    this.operating = true;
    const buttons = Array.from(
      this.root.querySelectorAll<HTMLButtonElement>("button"),
    );
    const disabled = buttons.map((button) => button.disabled);
    buttons.forEach((button) => {
      button.disabled = true;
    });
    try {
      await action();
    } catch (error) {
      this.notice!.textContent =
        error instanceof Error
          ? error.message
          : "Tag operation failed; persistence was not confirmed.";
    } finally {
      this.operating = false;
      buttons.forEach((button, index) => {
        button.disabled = disabled[index]!;
      });
      if (this.undoButton)
        this.undoButton.disabled = !this.application?.canUndo;
    }
  }
  private async previewApplication() {
    await this.operation(async () => {
      this.plan = await this.application!.preview();
      this.applicationReport!.hidden = false;
      this.applicationReport!.textContent = `Exact additions (${this.plan.additions.length}): ${this.plan.additions.join(" · ") || "None"}\nAccepted already present: ${this.plan.alreadyPresent.join(" · ") || "None"}\nPending terms not applied: ${this.plan.unresolved.join(" · ") || "None"}`;
      this.confirmButton!.hidden = false;
      this.notice!.textContent =
        "Inspect the exact additions, then confirm. Existing tags and their types are preserved.";
    });
  }
  private async applyAccepted() {
    const plan = this.plan;
    if (!plan) return;
    await this.operation(async () => {
      this.receipt = await this.application!.apply(plan);
      this.retained?.applied(
        this.receipt.added.length,
        this.receipt.added,
        "apply",
      );
      this.receipt.added.forEach((tag) => this.applied.add(tag));
      this.update(
        "Tag persistence verified. Immediate undo is available while this item remains unchanged.",
      );
      this.applicationReport!.hidden = false;
      this.applicationReport!.textContent = formatApplication(this.receipt);
    });
  }
  private async undoApplication() {
    await this.operation(async () => {
      const removed = await this.application!.undo();
      this.retained?.applied(-removed.length, removed, "undo");
      removed.forEach((tag) => this.applied.delete(tag));
      this.receipt = undefined;
      this.update(
        "Undo persistence verified. Pre-existing tags were preserved.",
      );
      this.applicationReport!.hidden = false;
      this.applicationReport!.textContent = `Tags undone: ${removed.join(" · ")}\nOnly tags introduced by this operation were removed.`;
    });
  }
  private filter() {
    if (!this.review) return;
    for (const row of this.review.rows()) {
      const card = this.cards.get(row.termId)!;
      card.element.hidden =
        !row.label.toLocaleLowerCase().includes(this.search) ||
        (this.pendingOnly && row.decision !== "pending");
    }
    for (const group of this.groups.values())
      group.element.hidden =
        !!(this.search || this.pendingOnly) &&
        ![...this.cards.values()].some(
          (card) => card.group === group.element && !card.element.hidden,
        );
  }
  /** Snapshot boundary for future application/queue integration; never applies tags. */
  reviewed() {
    return this.review?.reviewed();
  }
}

export async function openReviewWindow(
  parent: Window,
  rootURI: string,
  cancel: () => void,
  onClose: (view?: ReviewView) => void,
  copyTags?: (text: string) => void | Promise<void>,
): Promise<ReviewView> {
  const owner = parent as Window & {
    openDialog(url: string, name: string, features: string): Window;
  };
  const window = owner.openDialog(
    rootURI + "content/review.xhtml",
    "",
    "chrome,titlebar,close,centerscreen,resizable,dependent,dialog=no,width=940,height=740",
  );
  if (!window)
    throw new Error("Could not open the native classification review window.");
  return new Promise((resolve, reject) => {
    let view: ReviewView | undefined;
    let finished = false;
    const closeWithParent = () => window.close();
    parent.addEventListener("unload", closeWithParent, { once: true });
    const closed = () => {
      if (finished) return;
      finished = true;
      clearInterval(poll);
      clearTimeout(timeout);
      parent.removeEventListener("unload", closeWithParent);
      onClose(view);
      if (!view) reject(new Error("Review window was closed before loading."));
    };
    // A chrome window initially navigates away from about:blank. Its unload
    // must not cancel classification or consume the final document's listener.
    const check = () => {
      if (window.closed) {
        closed();
        return;
      }
      const root = window.document.getElementById("review-root");
      if (!root) return;
      clearInterval(poll);
      clearTimeout(timeout);
      view = new ReviewView(window.document, root, cancel, copyTags);
      window.addEventListener("unload", closed, { once: true });
      view.progress("Preparing publication classification…");
      resolve(view);
    };
    const poll = setInterval(check, 25);
    const timeout = setTimeout(() => {
      if (finished) return;
      finished = true;
      clearInterval(poll);
      parent.removeEventListener("unload", closeWithParent);
      window.close();
      reject(new Error("Review window did not load."));
    }, 10000);
    check();
  });
}
