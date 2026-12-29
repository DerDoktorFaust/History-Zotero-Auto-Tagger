import type { BatchEntry } from "../batch.ts";
import type { VocabularyIdentity } from "../vocabulary/types.ts";
import type { Ownership } from "../application/operations.ts";
import type { NativeTag } from "../application/service.ts";
import type { SourceSnapshot } from "../history/batch-selection.ts";
export interface StatisticsScope {
  libraryID: number;
  libraryName: string;
  collectionID?: number;
  collectionName?: string;
}
export interface StatisticsPublication {
  id: number;
  libraryID: number;
  key: string;
  metadataFingerprint?: string;
  dateModified?: string;
  source?: SourceSnapshot;
  stamp?: string;
  tags?: NativeTag[];
  ownership?: Ownership;
  ownershipAvailable: boolean;
}
export interface StatisticsHistory {
  jobID: string;
  timestamp: string;
  connection?: string;
  model?: string;
  entry?: BatchEntry;
  unavailable?: boolean;
}
export interface PerformanceRow {
  jobID: string;
  timestamp: string;
  publication: string;
  model: string;
  connection: string;
  vocabulary?: VocabularyIdentity;
  outcome: string;
  attention: boolean;
  attentionReason?: string;
  informationalNotices?: boolean;
  ms?: number;
  requests?: number;
  embeddingRequests?: number;
  hits?: number;
  misses?: number;
  avoided?: number;
}
export interface Metric {
  value: number | null;
  available: number;
  missing: number;
}
export interface StatisticsFilters {
  query: string;
  dimension: string;
  sort: "most" | "least" | "label";
  usage: "actual" | "proposed" | "owned";
  unused: boolean;
  model: string;
  connection: string;
  vocabulary: string;
  from: string;
  to: string;
  batch: string;
}
export const statisticsDefaults = (): StatisticsFilters => ({
  query: "",
  dimension: "",
  sort: "most",
  usage: "actual",
  unused: false,
  model: "",
  connection: "",
  vocabulary: "",
  from: "",
  to: "",
  batch: "",
});
export interface UsageCount {
  ids: number[];
}
export interface LibraryRow {
  id: number;
  key: string;
  classification: "current" | "stale" | "unknown" | "never" | "history_unknown";
  saved: boolean;
  failed: boolean;
  attention: boolean;
  application: "applied" | "partial" | "unapplied" | "unknown" | "none";
}
export interface StatisticsSnapshot {
  comparisons?: {
    id: string;
    createdAt: string;
    summary: import("../comparison/model.ts").Comparison["summary"];
  }[];
  scope: StatisticsScope;
  calculatedAt: string;
  configuration?: string;
  activeVocabulary: VocabularyIdentity;
  revision: number;
  dirty: boolean;
  publications: LibraryRow[];
  tags: Map<string, UsageCount>;
  ambiguousLabels: Set<string>;
  owned: Map<string, UsageCount>;
  proposals: Map<string, UsageCount>;
  performance: PerformanceRow[];
  counts: {
    totalTags: number;
    ownedTags: number;
    tagsUnavailable: number;
    ownershipUnavailable: number;
    missingHistoryRecords: number;
    legacyJobs: number;
  };
  warnings: string[];
}
export interface UsageRow {
  id: string;
  label: string;
  dimension: string;
  actual: number;
  proposed: number;
  owned: number;
  ambiguous: number;
  ids: number[];
}
