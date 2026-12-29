import { ClassificationReview } from "../review/state.ts";
import { tagSummary } from "../review/summary.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import type { Proposal } from "./pipeline.ts";
import type { DocumentEvidence } from "../document/types.ts";

import {
  proposalDimensions,
  dimensionCoverage,
  dimensionStatus,
} from "./dimensions.ts";

export function formatDocument(document: DocumentEvidence): string {
  return [
    `Evidence source: ${document.source}`,
    `Extraction: ${(document.extractionMs / 1000).toFixed(2)} s`,
    `Readable sections: ${document.sections.length}; characters: ${document.sections.reduce((n, s) => n + s.text.length, 0).toLocaleString()}`,
    ...document.sections
      .slice(0, 20)
      .map(
        (s) =>
          `${s.location} — ${s.kind}${s.heading ? " — " + s.heading : ""} (${s.text.length.toLocaleString()} characters)`,
      ),
    ...(document.attachments ?? []).map(
      (file) =>
        `Attachment ${file.attachment.libraryID}:${file.attachment.key} — ${file.attachment.filename ?? file.attachment.title}: ${file.status}; role ${file.role.role}${file.role.uncertain ? " (uncertain)" : ""}; ${file.sections.length} sections, ${file.sections.reduce((n, section) => n + section.text.length, 0)} characters.${file.reason ? " " + file.reason : ""}`,
    ),
    ...document.warnings,
  ].join("\n");
}
export function formatProposal(
  proposal: Proposal,
  engine: VocabularyEngine,
): string {
  const { result, coverage, timing, inference } = proposal;
  const sec = (ms: number) => (ms / 1000).toFixed(2) + " s";
  const tags = tagSummary(new ClassificationReview(engine, result, []), engine);
  const lines = [
    `PROPOSED VALID TAGS (${tags.direct} direct; ${tags.inherited} inherited)`,
    tags.labels.join("; ") || "None.",
    `UNCERTAIN / REQUIRES REVIEW: ${tags.uncertain.join("; ") || "None."}`,
    "",
    ...dimensionReport(proposal, engine),
    "",
    ...candidateReport(proposal),
    ...(proposal.chronology
      ? [
          `CHRONOLOGY: ${proposal.chronology.status}; validated scopes ${proposal.chronology.validatedScopes}; withheld ${proposal.chronology.withheldScopes}; granularity exclusions ${proposal.chronology.granularityExclusions}; boundary notices ${proposal.chronology.boundaryNotices}.`,
          ...(proposal.adjudication?.chronology?.scopes ?? []).map(
            (s) =>
              `${s.expression}: ${s.role}; ${s.status}; ${s.granularity ?? s.precision ?? "unresolved"}; ${s.reason}; mapped [${s.mappedIds.join(", ")}]; refs [${s.evidenceRefs.join(", ")}].${s.boundaryNotice ? " " + s.boundaryNotice : ""}`,
          ),
        ]
      : []),
    "DETAILS AND DIAGNOSTICS",
    ...(proposal.attachments ?? []).map(
      (file) =>
        `Attachment ${file.attachment.key} (${file.attachment.filename ?? file.attachment.title}): ${file.status}; ${file.role.role}${file.role.uncertain ? " (uncertain)" : ""}; ${file.eligiblePassages}/${file.passages} passages attributable; ${file.usedPassages ?? 0} reviewed; embedding cache ${file.embedding?.status ?? "unavailable"}, reused ${file.embedding?.reused ?? 0}, new ${file.embedding?.embedded ?? 0}.${file.reason ? " " + file.reason : ""}`,
    ),
    result.scholarlyAssessment.publication.title,
    ...(result.vocabularyIdentity
      ? [
          `Vocabulary identity: ${result.vocabularyIdentity.name} · ${result.vocabularyIdentity.version} · ${result.vocabularyIdentity.fingerprint}`,
        ]
      : []),
    `Connection: ${proposal.settings.connectionName ?? "Local inference"} | Model: ${proposal.model} | Vocabulary ${result.vocabularyVersion}`,
    `Evidence: ${proposal.source}; ${proposal.fullExtraction ? "native extraction returned readable content" : "limited or failed extraction"}`,
    `Evidence reviewed: ${coverage.usedPassages}/${coverage.availablePassages} document passages; ${coverage.usedSections}/${coverage.availableSections} sections; ${coverage.usedCharacters.toLocaleString()}/${coverage.availableCharacters.toLocaleString()} extracted eligible characters.`,
    ...(proposal.semantic
      ? [
          `Semantic retrieval: ${proposal.semantic.status}; model ${proposal.semantic.model ?? "none"}; dimensions ${proposal.semantic.dimensions ?? "unverified"}; cache ${proposal.semantic.cache}; ${proposal.semantic.requests} embedding requests, ${sec(proposal.semantic.totalMs)}.${proposal.semantic.error ? " " + proposal.semantic.error : ""}`,
        ]
      : []),
    `Candidates offered: ${coverage.offeredIds}/${coverage.candidateIds} retrieved`,
    `Facet coverage (presented/retrieved): ${engine.vocabulary.facets
      .map((facet) => {
        const rows = proposal.audit.filter(
          (entry) => engine.get(entry.id)?.facet === facet.id,
        );
        return `${facet.name} ${rows.filter((entry) => entry.offered > 0).length}/${rows.length}`;
      })
      .join("; ")}`,
  ];
  for (const status of [
    "direct",
    "inherited",
    "uncertain",
    "rejected",
  ] as const) {
    const rows = result.terms.filter((t) => t.status === status);
    lines.push(
      "",
      `${status === "direct" ? "PROPOSED DIRECT TAGS" : status === "inherited" ? "INHERITED TAGS" : status.toUpperCase()} (${rows.length})`,
    );
    for (const row of rows) {
      const term = engine.get(row.termId)!;
      lines.push(
        `${term.label} [${term.id}]${term.historical_dates?.kind && term.historical_dates.kind !== "conventional_or_event_extent" ? " — " + term.historical_dates.display : ""}`,
      );
      for (const assessment of row.assessments)
        lines.push(
          `  ${assessment.rationale}`,
          ...assessment.evidence.map((e) => "  " + e),
        );
      for (const path of row.inferencePaths)
        lines.push(
          "  Inherited: " + path.map((id) => engine.get(id)!.label).join(" → "),
        );
      for (const path of row.blockedInferencePaths)
        lines.push(
          "  Blocked: " + path.map((id) => engine.get(id)!.label).join(" → "),
        );
    }
  }
  if (result.conflicts.length)
    lines.push(
      "",
      `CONFLICTS (${result.conflicts.length})`,
      ...result.conflicts.map(
        (c) => `${c.kind}: ${engine.get(c.termId)?.label ?? c.termId}`,
      ),
    );
  if (proposal.priorAssessments.length)
    lines.push(
      "",
      "Follow-up reconsidered earlier uncertainty:",
      ...proposal.priorAssessments.map(
        (a) => `${engine.get(a.termId)?.label}: ${a.rationale}`,
      ),
    );
  lines.push("", "MISSING VOCABULARY CONCEPTS");
  for (const missing of result.scholarlyAssessment.proposedMissingConcepts ??
    [])
    lines.push(
      `${missing.label} (${missing.proposedFacet}) — ${missing.definition ?? ""}\n  ${missing.rationale}`,
      ...missing.evidence,
    );
  lines.push(
    "",
    "PROCESSING AND PERFORMANCE",
    `Time: extraction ${sec(timing.extractionMs)}, evidence ${sec(timing.evidenceMs)}, retrieval ${sec(timing.retrievalMs)}, LLM ${sec(inference.llmMs)}, total ${sec(timing.totalMs)}`,
    `Requests: ${inference.requests}; context budget ${proposal.settings.contextTokens}; peak estimated context ${inference.maximumEstimatedContext}; estimated input tokens ${inference.estimatedInputTokens}.`,
    `Server usage (${inference.requestsWithUsage}/${inference.requests} requests): ${inference.reportedInputTokens} input / ${inference.reportedOutputTokens} output tokens.`,
    `Server-reported reasoning tokens: ${inference.reportedReasoningTokens ?? "unavailable"}.`,
    `Dimension validation: ${proposal.dimensional?.validationAttempts ?? "not recorded"} attempts; ${proposal.dimensional?.repairAttempts ?? "not recorded"} repairs; ${sec(proposal.dimensional?.validationMs ?? 0)}.`,
  );
  if (proposal.invalidIds.length)
    lines.push("", "EXCLUDED IDS", ...proposal.invalidIds);
  lines.push(
    "",
    "WARNINGS",
    ...(proposal.warnings.length ? proposal.warnings : ["None."]),
    "",
    "Temporary proposal. No tags were applied.",
  );
  return lines.join("\n");
}

function dimensionReport(
  proposal: Proposal,
  engine: VocabularyEngine,
): string[] {
  const rows = proposalDimensions(engine, proposal.result.dimensions);
  const coverage = dimensionCoverage(rows);
  const lines = ["TAGS BY DIMENSION"];
  for (const row of rows) {
    const labels = proposal.result.assignedTermIds
      .filter((id) => engine.get(id)?.facet === row.id)
      .map((id) => engine.get(id)!.label)
      .sort((a, b) => a.localeCompare(b));
    lines.push(
      `${engine.vocabulary.facets.find((f) => f.id === row.id)!.name} — ${dimensionStatus(row)}: ${labels.join("; ") || "None."}`,
    );
  }
  lines.push(
    "",
    "DIMENSIONAL COVERAGE",
    `${coverage.evaluated} of ${coverage.required} dimensions evaluated; ${coverage.validated} validated; ${coverage.unresolved} unresolved. ${coverage.responseComplete ? "Complete response coverage." : "INCOMPLETE response coverage."}`,
    "",
    "DIMENSION EXPLANATIONS / UNRESOLVED OR INAPPLICABLE",
  );
  for (const row of rows)
    lines.push(
      `${row.id} (${dimensionStatus(row)}): ${row.rationale}`,
      ...row.issues.map((i) => `  Validation: ${i}`),
      ...row.evidence.map((e) => `  ${e}`),
      ...(row.confidence === undefined
        ? []
        : [`  Model-reported confidence: ${row.confidence}`]),
    );
  return lines;
}

export function candidateReport(proposal: Proposal): string[] {
  const c = proposal.adjudication?.coverage;
  if (!c) return [];
  return [
    "CANDIDATE ADJUDICATION",
    ...proposal
      .adjudication!.inventory.filter((c) => c.structuralEvidence)
      .map(
        (c) =>
          `${c.id}: ${c.structuralEvidence!.outcome}; ${c.adjudicationStatus}; ${c.validationStatus}; judgment ${c.judgment?.score ?? "none/uncertain"}; sources [${c.structuralEvidence!.sources.map((s) => `${s.ref}: ${s.relationship}${s.attachment ? ` (${s.attachment})` : ""}`).join(", ")}]; ${c.validationIssues.join("; ")}`,
      ),
    ...(proposal.admission
      ? [
          "LEXICAL BASELINE / SEMANTIC EXPANSION",
          ...proposal.admission.map(
            (d) =>
              `${d.id}: lexical baseline ${d.lexicalBaseline}; preserved ${d.lexicalPreserved}; additional semantic ${d.additionalSemantic}; adaptive ${d.additionalAdaptive ?? 0}; both ${d.both}; final direct expansion classifications ${d.semanticExpansionClassifications.length} [${d.semanticExpansionClassifications.join(", ")}]; admitted without judgment ${d.admittedWithoutJudgment.length}; unadjudicated due to budget ${d.unadjudicatedBudget.length} [${d.unadjudicatedBudget.join(", ")}].`,
          ),
        ]
      : []),
    `${c.retrieved} retrieved; ${c.admitted} admitted; ${c.excluded} excluded before adjudication; ${c.offered} offered.`,
    `${c.validDecisions} valid individual judgments; ${c.deterministic} deterministically established; ${c.adjudicated}/${c.admitted} covered.`,
    `Judgments: ${c.rejected} inapplicable, ${c.incidental} incidental, ${c.significant} significant, ${c.central} central, ${c.uncertain} uncertain.`,
    `Unevaluated: ${c.notOffered} not offered, ${c.missing} missing, ${c.invalid} invalid. Positive evidence: ${c.validatedPositive} accepted, ${c.withheldPositive} withheld.`,
    `Candidate evidence: ${proposal.adjudication!.inventory.filter((c) => c.admitted && c.evidenceState === "none_retrieved").length} without meaningful retrieved evidence; ${proposal.adjudication!.inventory.filter((c) => c.admitted && c.evidenceState === "resource_excluded").length} excluded by resource constraints.`,
    ...proposal
      .adjudication!.batches.filter((b) => b.candidateEvidence?.length)
      .flatMap((b) =>
        b.candidateEvidence.map(
          (c) =>
            `${b.id} ${c.id}: ${c.status}; required [${c.required.join(", ")}]; offered [${c.offered.join(", ")}]; additional [${c.additional.join(", ")}].`,
        ),
      ),
    `Decision coverage: ${c.decisionCoverageComplete ? "complete" : "incomplete"}; unresolved candidates: ${c.unresolved}; overall classification: ${c.complete ? "complete" : "incomplete"}.`,
    `Batches: ${proposal.adjudication!.batches.filter((b) => b.requests.length).length} attempted; ${proposal.adjudication!.batches.filter((b) => !b.requests.length && b.status !== "complete").length} pending or blocked; truncated responses: ${proposal.inference.truncatedResponses ?? 0}.`,
    "",
  ];
}
