import {
  processingPresentation,
  type ProcessingPresentation,
} from "../classification/presentation.ts";
import { publicModelIdentity } from "../comparison/identity.ts";
import {
  isSkipped,
  modeLabels,
  type SourceSnapshot,
} from "./batch-selection.ts";
import type { Batch, BatchEntry } from "../batch.ts";
import type { Proposal } from "../classification/pipeline.ts";
import type { PublicationMetadata } from "../classification/evidence.ts";
import type { ModelSettings } from "../llm/settings.ts";
import { endpoint } from "../llm/settings.ts";
import type { Assessment } from "../vocabulary/classification.ts";
import { classificationCompletion } from "../classification/completion.ts";

export interface HistoryEntryInfo {
  modelIdentity?: import("../comparison/identity.ts").ModelIdentity;
  methodFingerprint?: string;
  deterministicIds?: string[];
  consolidation?: {
    comparisonID: string;
    sourceResults?: string[];
    strategy: import("../comparison/model.ts").Strategy;
    terms: Record<string, string[]>;
    direct: string[];
    inherited: string[];
  };
  sourceSnapshot?: SourceSnapshot;
  classificationRevision?: string;
  vocabulary?: import("../vocabulary/types.ts").VocabularyIdentity;
  metadataFingerprint?: string;
  configurationFingerprint?: string;
  dateModified?: string;
  outdated?: boolean;
  sourceIDs?: number[];
  tags?: { id: string; label: string; origin: string }[];
  applicationEvents?: {
    timestamp: string;
    delta: number;
    action?: "apply" | "undo";
    tags?: { id: string; label: string }[];
  }[];
}
export interface HistorySummary {
  preservedSources?: string[];
  modelIdentity?: import("../comparison/identity.ts").ModelIdentity;
  queueState?: import("../persistent-queue.ts").JobState;
  id: string;
  timestamp: string;
  completedAt?: string;
  pluginVersion: string;
  model: string;
  elapsedMs: number;
  finished: boolean;
  legacy?: boolean;
  diagnostics?: boolean;
  entries: {
    presentation?: ProcessingPresentation;
    id: number;
    libraryID: number;
    key: string;
    title: string;
    status: BatchEntry["status"];
    approved: number;
    applied: number;
    modelIdentity?: import("../comparison/identity.ts").ModelIdentity;
    methodFingerprint?: string;
    configurationFingerprint?: string;
    metadataFingerprint?: string;
    sourceSnapshot?: SourceSnapshot;
    classificationRevision?: string;
    vocabulary?: import("../vocabulary/types.ts").VocabularyIdentity;
    dateModified?: string;
    outdated?: boolean;
    sourceIDs?: number[];
    applicationConfirmed?: boolean;
  }[];
}
// A local change detector, not a security or embedding compatibility boundary.
export function historyFingerprint(value: unknown): string {
  const text = JSON.stringify(value);
  let a = 2166136261,
    b = 5381;
  for (const c of text) {
    const n = c.codePointAt(0)!;
    a = Math.imul(a ^ n, 16777619);
    b = Math.imul(b, 33) ^ n;
  }
  return `${(a >>> 0).toString(16)}-${(b >>> 0).toString(16)}`;
}
export const metadataFingerprint = (m: PublicationMetadata) =>
  historyFingerprint([
    m.title,
    m.abstract,
    m.itemType,
    m.creators,
    m.publicationDate,
    m.publicationPlace,
    m.publisher,
    m.container,
    m.language,
  ]);
const short = (v: string, n = 320) => v.slice(0, n);
const evidence = (v: readonly string[]) =>
  v.slice(0, 3).map((v) => short(v, 420));
function assessment(a: Assessment): Assessment {
  return {
    termId: a.termId,
    status: a.status,
    rationale: short(a.rationale),
    evidence: evidence(a.evidence),
    ...(a.rejectionScope ? { rejectionScope: a.rejectionScope } : {}),
  };
}
export function publicSettings(s: ModelSettings): ModelSettings {
  let base = "";
  try {
    base = endpoint(s.apiBaseURL).base;
  } catch {
    /* Never retain unsafe endpoint strings. */
  }
  return {
    apiBaseURL: base,
    modelIdentifier: short(s.modelIdentifier, 500),
    contextTokens: s.contextTokens,
    generationTokens: s.generationTokens,
    timeoutSeconds: s.timeoutSeconds,
    maxRequests: s.maxRequests,
    maxSeconds: s.maxSeconds,
    thorough: s.thorough,
    adjudicationBatchSize: s.adjudicationBatchSize,
    provider: s.provider,
    structuredMode: s.structuredMode,
  };
}
export function compactProposal(p: Proposal): Proposal {
  const result = p.result;
  const required = new Set(
    result.conflicts.flatMap((c) => [c.termId, ...(c.path ?? [])]),
  );
  const terms = result.terms
    .filter((t) => t.status !== "rejected" || required.has(t.termId))
    .map((t) => ({
      termId: t.termId,
      status: t.status,
      assessments: t.assessments.map(assessment),
      inferencePaths: t.inferencePaths,
      blockedInferencePaths: t.blockedInferencePaths,
    }));
  return {
    vocabulary: p.vocabulary,
    result: {
      vocabularyIdentity: result.vocabularyIdentity,
      schemaVersion: result.schemaVersion,
      vocabularyVersion: result.vocabularyVersion,
      scholarlyAssessment: {
        publication: result.scholarlyAssessment.publication,
        decisions: terms.flatMap((t) => t.assessments),
        proposedMissingConcepts:
          result.scholarlyAssessment.proposedMissingConcepts
            ?.slice(0, 12)
            .map((m) => ({
              label: short(m.label),
              definition: m.definition ? short(m.definition) : undefined,
              rationale: short(m.rationale),
              evidence: evidence(m.evidence),
              proposedFacet: m.proposedFacet,
            })),
      },
      terms,
      assignedTermIds: result.assignedTermIds,
      conflicts: result.conflicts,
      invalidIds: result.invalidIds,
      dimensions: result.dimensions?.map((d) => ({
        id: d.id,
        status: d.status,
        evaluationState: d.evaluationState,
        evaluated: d.evaluated,
        valid: d.valid,
        selectedTermIds: d.selectedTermIds,
        rationale: short(d.rationale),
        evidence: evidence(d.evidence),
        issues: d.issues.slice(0, 10).map((s) => short(s)),
        queries: [],
      })),
    },
    ...(p.chronology ? { chronology: p.chronology } : {}),
    ...(p.chronologyInference
      ? { chronologyInference: p.chronologyInference }
      : {}),
    source: p.source,
    fullExtraction: p.fullExtraction,
    coverage: p.coverage,
    warnings: p.warnings.slice(0, 30).map((v) => short(v)),
    invalidIds: p.invalidIds,
    model: short(p.model, 500),
    settings: publicSettings(p.settings),
    timing: p.timing,
    inference: Object.fromEntries(
      Object.entries(p.inference).filter(([, v]) => typeof v === "number"),
    ) as unknown as Proposal["inference"],
    analysis: { concepts: [], queries: [] },
    priorAssessments: [],
    audit: [],
    dimensional: p.dimensional
      ? { ...p.dimensional, candidates: [] }
      : undefined,
    semantic: p.semantic
      ? {
          enabled: p.semantic.enabled,
          status: p.semantic.status,
          model: p.semantic.model,
          cache: p.semantic.cache,
          requests: p.semantic.requests,
          inputs: p.semantic.inputs,
          requestMs: p.semantic.requestMs,
          totalMs: p.semantic.totalMs,
          passageCount: p.semantic.passageCount,
          documentCache: p.semantic.documentCache
            ? { ...p.semantic.documentCache, reason: undefined }
            : undefined,
        }
      : undefined,
  };
}
export function compactBatch(batch: Batch): Batch {
  return {
    version: 1,
    alternativeModel: batch.alternativeModel,
    preservedSources: batch.preservedSources,
    historyVersion: 1,
    queue: batch.queue,
    id: batch.id,
    selection: batch.selection,
    pluginVersion: batch.pluginVersion,
    timestamp: batch.timestamp,
    completedAt: batch.completedAt,
    elapsedMs: batch.elapsedMs,
    finished: batch.finished,
    rejected: batch.rejected.slice(0, 40).map((v) => short(v)),
    configuration: batch.configuration
      ? {
          inference: publicSettings(batch.configuration.inference),
          admission: batch.configuration.admission,
          embedding: batch.configuration.embedding
            ? {
                enabled: batch.configuration.embedding.enabled,
                apiBaseURL: (() => {
                  try {
                    return endpoint(batch.configuration!.embedding!.apiBaseURL)
                      .base;
                  } catch {
                    return "";
                  }
                })(),
                modelIdentifier: short(
                  batch.configuration.embedding.modelIdentifier,
                  500,
                ),
                auth: "none",
                instructionMode: batch.configuration.embedding.instructionMode,
                queryInstruction: "",
                expansion: batch.configuration.embedding.expansion,
              }
            : undefined,
        }
      : undefined,
    entries: batch.entries.map((entry) => {
      const p = entry.proposal ? compactProposal(entry.proposal) : undefined;
      return {
        compactDiagnosticRecord: entry.compactDiagnosticRecord,
        checkpointElapsedMs: entry.checkpointElapsedMs,
        attempts: entry.attempts,
        infrastructureFailure: entry.infrastructureFailure,
        id: entry.id,
        skipReason: entry.skipReason,
        previousClassification: entry.previousClassification,
        libraryID: entry.libraryID,
        key: entry.key,
        title: short(entry.title, 1000),
        status:
          !batch.queue &&
          entry.proposal &&
          ["Processing", "Queued"].includes(entry.status)
            ? classificationCompletion(entry.proposal)
            : entry.status,
        startedAt: entry.startedAt,
        completedAt: entry.completedAt,
        elapsedMs: entry.elapsedMs,
        applied: entry.applied,
        error: entry.error ? short(entry.error) : undefined,
        history: entry.history
          ? {
              modelIdentity:
                publicModelIdentity(entry.history.modelIdentity) ?? undefined,
              methodFingerprint: entry.history.methodFingerprint,
              deterministicIds: entry.history.deterministicIds,
              consolidation: entry.history.consolidation,
              vocabulary: entry.history.vocabulary,
              metadataFingerprint: entry.history.metadataFingerprint,
              sourceSnapshot: entry.history.sourceSnapshot
                ? {
                    fingerprint: entry.history.sourceSnapshot.fingerprint,
                    complete: entry.history.sourceSnapshot.complete,
                  }
                : undefined,
              classificationRevision: entry.history.classificationRevision,
              configurationFingerprint: entry.history.configurationFingerprint,
              dateModified: entry.history.dateModified,
              outdated: entry.history.outdated,
              sourceIDs: entry.history.sourceIDs,
              tags: entry.history.tags?.map((t) => ({
                id: t.id,
                label: short(t.label, 500),
                origin: t.origin,
              })),
              applicationEvents: entry.history.applicationEvents
                ?.slice(-30)
                .map((e) => ({
                  timestamp: e.timestamp,
                  delta: e.delta,
                  action: e.action,
                  tags: e.tags?.map((t) => ({
                    id: t.id,
                    label: short(t.label, 500),
                  })),
                })),
            }
          : undefined,
        proposal: p,
        metadata: entry.metadata
          ? {
              publication: {
                id: entry.metadata.publication.id,
                libraryID: entry.metadata.publication.libraryID,
                key: entry.metadata.publication.key,
                title: short(entry.metadata.publication.title, 1000),
              },
              itemType: entry.metadata.itemType,
              publicationDate: short(entry.metadata.publicationDate),
              publicationPlace: short(entry.metadata.publicationPlace),
              publisher: short(entry.metadata.publisher),
              container: short(entry.metadata.container),
              language: short(entry.metadata.language),
              title: short(entry.metadata.title, 1000),
              abstract: "",
              creators: entry.metadata.creators.map((v) => short(v)),
            }
          : undefined,
        review:
          entry.review && p
            ? {
                schemaVersion: 1,
                classification: p.result,
                publication: p.result.scholarlyAssessment.publication,
                vocabularyVersion: p.result.vocabularyVersion,
                existingTags: [],
                decisions: entry.review.decisions,
                acceptedTermIds: entry.review.acceptedTermIds,
                inheritedTermIds: entry.review.inheritedTermIds,
                additions: entry.review.additions,
                pendingTermIds: entry.review.pendingTermIds,
                complete: entry.review.complete,
              }
            : undefined,
      };
    }),
  };
}
export function historySummary(
  batch: Batch,
  diagnostics = false,
): HistorySummary {
  return {
    id: batch.id,
    preservedSources: batch.preservedSources,
    modelIdentity:
      publicModelIdentity(
        batch.entries.find((e) => e.history?.modelIdentity)?.history
          ?.modelIdentity,
      ) ?? undefined,
    queueState: batch.queue?.state,
    timestamp: batch.timestamp,
    completedAt: batch.completedAt,
    pluginVersion: batch.pluginVersion,
    model:
      batch.configuration?.inference.modelIdentifier ??
      batch.entries.find((e) => e.proposal)?.proposal?.model ??
      (batch.entries.length && batch.entries.every((e) => isSkipped(e.status))
        ? "No inference (all skipped)"
        : "Unavailable"),
    elapsedMs: batch.elapsedMs,
    finished: batch.finished,
    diagnostics,
    entries: batch.entries.map((e) => ({
      presentation: processingPresentation(e),
      id: e.id,
      libraryID: e.libraryID,
      key: e.key,
      title: e.title,
      status: e.status,
      approved: e.review?.acceptedTermIds.length ?? 0,
      applied: e.applied,
      modelIdentity: publicModelIdentity(e.history?.modelIdentity) ?? undefined,
      methodFingerprint: e.history?.methodFingerprint,
      configurationFingerprint: e.history?.configurationFingerprint,
      metadataFingerprint: e.history?.metadataFingerprint,
      sourceSnapshot: e.history?.sourceSnapshot,
      classificationRevision: e.history?.classificationRevision,
      vocabulary: e.history?.vocabulary,
      dateModified: e.history?.dateModified,
      outdated: e.history?.outdated,
      sourceIDs: e.history?.sourceIDs,
      applicationConfirmed:
        e.history?.applicationEvents?.at(-1)?.action === "apply" ||
        (!e.history?.applicationEvents?.at(-1)?.action &&
          (e.history?.applicationEvents?.at(-1)?.delta ?? -1) >= 0),
    })),
  };
}
export function historyMarkdown(batch: Batch): string {
  const plain = (s: string) => s.replace(/[\r\n]/gu, " ");
  return (
    `# Classification history\n\n${batch.timestamp} · ${batch.id}\n\n` +
    (batch.selection
      ? `Processing mode: ${batch.selection.options.force ? "Force all selected publications" : modeLabels[batch.selection.options.mode]}\n\n`
      : "") +
    batch.entries
      .map(
        (e) =>
          `## ${plain(e.title)}\n\n${e.status} · ${(e.elapsedMs ?? 0) / 1000}s · ${e.applied} tags applied\n\n${e.skipReason ?? ""}${e.previousClassification ? ` Previous result: ${e.previousClassification.jobID}.` : ""}\n\n` +
          (e.history?.tags ?? [])
            .map((t) => `- ${plain(t.label)} (${t.id}; ${t.origin})`)
            .join("\n") +
          "\n\n" +
          (e.proposal?.result.terms ?? [])
            .map(
              (t) =>
                `${t.termId}: ${t.assessments.map((a) => `${plain(a.rationale)} ${a.evidence.map(plain).join("; ")}`).join(" ")}`,
            )
            .join("\n\n") +
          `\n\nWarnings: ${e.proposal?.warnings.map(plain).join("; ") || e.error || "None"}\n\nReview: ${e.review?.decisions.map((d) => `${d.termId}: ${d.decision}`).join("; ") || "Pending"}\n`,
      )
      .join("\n")
  );
}
