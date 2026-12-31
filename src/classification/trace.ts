import type { AdmissionLimits } from "./adaptive.ts";
import type { AdmissionDimensionSummary } from "./admission-diagnostics.ts";
import type { SemanticQuality } from "../semantic/quality.ts";
import type {
  SemanticRetrieval,
  SemanticDiagnostics,
} from "../semantic/service.ts";
import type { AdjudicationRecord } from "./adjudication.ts";
import type { ModelExchange, Message } from "../llm/client.ts";

/** Opt-in, in-memory developer data. Contains source excerpts; never credentials. */
export interface ClassificationDiagnostics {
  version: 1;
  source: unknown;
  retrieval: { elapsedMs: number; facets: CandidateRanking[] }[];
  requests: {
    stage: string;
    messages: readonly Message[];
    schema: Record<string, unknown>;
    exchanges: ModelExchange[];
    response?: unknown;
    error?: string;
  }[];
  validation: unknown[];
  postprocessing: unknown[];
  adjudication?: AdjudicationRecord;
  semantic?: SemanticDiagnostics;
  admission?: AdmissionDimensionSummary[];
  adaptiveAdmission?: unknown;
  final?: unknown;
}
export interface CandidateRanking {
  facet: string;
  candidates: {
    id: string;
    rank: number;
    score: number | null;
    priority: boolean;
    evidenceRefs?: string[];
    chapterEvidenceRef?: string;
    lexicalBaselineAdmission?: boolean;
    lexicalRank?: number;
    lexicalScore?: number | null;
    semanticQualityRank?: number;
    semanticQuality?: SemanticQuality;
    semanticRank?: number;
    semanticScore?: number;
    semanticDiscovered?: boolean;
    semanticAdmission?: boolean;
    semanticQualified?: boolean;
    semanticExpansion?: boolean;
    semanticExclusionReason?: string;
    semanticEvidence?: { ref: string; score: number }[];
    identityEvidenceRefs?: string[];
    signals: { source: string; score: number; boost: number }[];
  }[];
}
export interface ClassificationOptions {
  diagnostics?: boolean;
  semantic?: SemanticRetrieval;
  admissionLimits?: AdmissionLimits;
}
export function snapshot<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
