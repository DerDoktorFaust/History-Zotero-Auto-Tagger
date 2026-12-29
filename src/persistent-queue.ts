import {
  largeDocumentPolicy,
  type LargeDocumentPolicy,
} from "./document/policy.ts";
import type { Batch } from "./batch.ts";
import type { ConnectionProfile } from "./llm/profiles.ts";
import { publicSettings, historyFingerprint } from "./history/records.ts";
import {
  validateSemanticSettings,
  type SemanticSettings,
} from "./semantic/settings.ts";
import type { AdmissionLimits } from "./classification/adaptive.ts";
import type { VocabularyIdentity } from "./vocabulary/types.ts";
import { CLASSIFICATION_REVISION } from "./history/batch-selection.ts";

export type JobState =
  | "queued"
  | "running"
  | "paused"
  | "interrupted"
  | "completed"
  | "completed_with_failures"
  | "cancelled";
export interface QueueSnapshot {
  largeDocumentPolicy?: LargeDocumentPolicy;
  inference: ConnectionProfile;
  embedding: SemanticSettings;
  admission: AdmissionLimits;
  vocabulary: VocabularyIdentity;
  revision: string;
  configurationFingerprint?: string;
  diagnostics: boolean;
}
/** Explicit allowlists: credentials, arbitrary profile properties and large artifacts
 * cannot enter the durable execution snapshot. Endpoint validation strips userinfo. */
export function queueSnapshot(s: QueueSnapshot): QueueSnapshot {
  return {
    largeDocumentPolicy: largeDocumentPolicy(s.largeDocumentPolicy),
    inference: {
      ...publicSettings(s.inference),
      id: s.inference.id,
      connectionName: s.inference.connectionName,
      provider: s.inference.provider,
      structuredMode: s.inference.structuredMode,
      auth: s.inference.auth,
      trustedEndpoint: s.inference.trustedEndpoint,
    },
    embedding: validateSemanticSettings(s.embedding, false),
    admission: { ...s.admission },
    vocabulary: { ...s.vocabulary },
    revision: s.revision,
    configurationFingerprint: s.configurationFingerprint,
    diagnostics: s.diagnostics,
  };
}
export function resumeConflict(
  original: QueueSnapshot,
  current: QueueSnapshot,
): string | undefined {
  if (original.revision !== CLASSIFICATION_REVISION)
    return "The classification algorithm version changed. Use a new batch with the current configuration.";
  if (original.vocabulary.fingerprint !== current.vocabulary.fingerprint)
    return "The original vocabulary is not selected or available. Restore it before resuming, or create a new batch.";
  const compatible = (s: QueueSnapshot) => {
    const safe = queueSnapshot(s);
    // Extraction policy is captured, but ask/automatic have the same automatic
    // behavior in batches. Changing this interactive preference does not block resume.
    return historyFingerprint([
      safe.inference.id,
      publicSettings(safe.inference),
      safe.inference.auth,
      safe.inference.trustedEndpoint,
      safe.embedding,
      safe.admission,
      safe.vocabulary.fingerprint,
      safe.revision,
    ]);
  };
  if (compatible(original) !== compatible(current))
    return "Classification or embedding settings changed. Restore the original configuration before resuming, or explicitly create a new batch. Completed results are preserved.";
  return undefined;
}
export function retryFailures(batch: Batch) {
  if (!batch.queue || batch.queue.state === "running")
    throw new Error("Stop the worker before retrying failures.");
  for (const e of batch.entries)
    if (
      e.status === "Failed" ||
      e.status === "Incomplete" ||
      e.status === "Canceled or not processed" ||
      e.infrastructureFailure
    ) {
      e.status = "Queued";
      // Prior partial results remain durable until this attempt is committed.
      e.infrastructureFailure = false;
    }
  batch.finished = false;
  batch.completedAt = undefined;
  batch.queue.state = "queued";
}
