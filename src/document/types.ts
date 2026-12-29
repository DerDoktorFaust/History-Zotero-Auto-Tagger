import type {
  PdfCandidate,
  Publication,
  StopSignal,
  AttachmentCandidate,
} from "../pdf/extraction.ts";

export type DocumentFormat = "pdf" | "epub";
export interface DocumentCandidate extends PdfCandidate {
  format: DocumentFormat;
}
export interface DocumentSection {
  id: string;
  location: string;
  heading?: string;
  kind: "body" | "contents" | "backmatter" | "frontmatter";
  text: string;
}
export type SourceRole =
  | "primary"
  | "primary_portion"
  | "review"
  | "supplement"
  | "uncertain";
export interface SourceRoleAssessment {
  role: SourceRole;
  uncertain: boolean;
  reason: string;
}
export interface AttachmentEvidence {
  attachment: AttachmentCandidate;
  status: "processed" | "skipped" | "failed" | "duplicate";
  reason?: string;
  duplicateOf?: string;
  role: SourceRoleAssessment;
  sections: DocumentSection[];
  warnings: string[];
  extractionMs: number;
  incomplete: boolean;
  totalPdfPages?: number;
}
export interface PassageSource {
  id: number;
  libraryID: number;
  key: string;
  title: string;
  filename?: string;
  format: DocumentFormat;
  role: SourceRole;
  roleUncertain: boolean;
  contextual: boolean;
  attribution: "parent_publication" | "uncertain";
  retrievalEligible: boolean;
  practiceAttribution: boolean;
  parentScope: boolean;
  independenceKey?: string;
}
export interface AttachmentEmbeddingDiagnostics {
  libraryID: number;
  key: string;
  passages: number;
  reused: number;
  embedded: number;
  status:
    | "hit"
    | "partial"
    | "miss"
    | "unavailable"
    | "disabled"
    | "not_requested";
}
export interface AttachmentDiagnostics {
  attachment: AttachmentCandidate;
  status: AttachmentEvidence["status"];
  reason?: string;
  duplicateOf?: string;
  role: SourceRoleAssessment;
  sections: number;
  characters: number;
  passages: number;
  eligiblePassages: number;
  usedPassages?: number;
  extractionMs: number;
  warnings: string[];
  embedding?: AttachmentEmbeddingDiagnostics;
}
export interface DocumentEvidence {
  source: DocumentFormat | "mixed" | "metadata-only";
  attachment?: DocumentCandidate;
  attachments?: AttachmentEvidence[];
  sections: DocumentSection[];
  extractionMs: number;
  warnings: string[];
  incomplete: boolean;
  totalPdfPages?: number;
}
export interface DocumentOptions {
  /** Batch execution uses automatic embedded-text access, never a modal question. */
  unattended?: boolean;
  signal?: StopSignal;
  /** Legacy API compatibility; classification now processes all discovered supported files. */
  choose(candidates: readonly DocumentCandidate[]): DocumentCandidate | null;
  confirmLarge(candidate: DocumentCandidate): boolean;
}
export interface DocumentSource {
  discover(publication: Publication): Promise<PdfCandidate[]>;
}
export const cancelled = () => new Error("Classification cancelled.");
