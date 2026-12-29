import { CLASSIFICATION_REVISION } from "../history/batch-selection.ts";
import { readAdmissionLimits } from "../classification/adaptive.ts";
import { modelIdentity } from "../comparison/identity.ts";
import {
  readProfiles,
  type ConnectionProfile,
  type ConnectionHost,
} from "../llm/profiles.ts";
import { readSemanticSettings } from "../semantic/settings.ts";
import {
  historyFingerprint,
  publicSettings,
  metadataFingerprint,
} from "../history/records.ts";
import type { BatchEntry } from "../batch.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import type { PublicationMetadata } from "../classification/evidence.ts";
import type { BibliographicItem } from "./api.ts";
export function historyConfiguration(
  host: ConnectionHost,
  vocabularyVersion?:
    | string
    | import("../vocabulary/types.ts").VocabularyIdentity,
  selected?: ConnectionProfile,
): string | undefined {
  try {
    const profiles = readProfiles(host.Prefs),
      active =
        selected ?? profiles.profiles.find((p) => p.id === profiles.activeId);
    if (!active) return undefined;
    const embedding = readSemanticSettings(host.Prefs);
    return historyFingerprint([
      active.id,
      publicSettings(active),
      vocabularyVersion ??
        host.HistoryAutoTaggerVocabularies?.catalog.active().identity,
      readAdmissionLimits(host.Prefs),
      embedding.enabled,
      embedding.apiBaseURL,
      embedding.modelIdentifier,
      embedding.instructionMode,
      embedding.queryInstruction,
      embedding.expansion,
    ]);
  } catch {
    return undefined;
  }
}
export function methodFingerprint(
  host: ConnectionHost,
  profile: ConnectionProfile,
): string {
  const settings = publicSettings(profile);
  delete (settings as Partial<typeof settings>).apiBaseURL;
  delete (settings as Partial<typeof settings>).modelIdentifier;
  delete settings.provider;
  const embedding = readSemanticSettings(host.Prefs);
  return historyFingerprint([
    settings,
    readAdmissionLimits(host.Prefs),
    embedding.enabled,
    embedding.apiBaseURL,
    embedding.modelIdentifier,
    embedding.instructionMode,
    embedding.queryInstruction,
    embedding.expansion,
  ]);
}
export function recordEntryContext(
  entry: BatchEntry,
  host: ConnectionHost,
  engine: VocabularyEngine,
  item: BibliographicItem & { dateModified?: string },
) {
  const profiles = readProfiles(host.Prefs);
  const profile = profiles.profiles.find((p) => p.id === profiles.activeId);
  entry.history = {
    ...entry.history,
    modelIdentity:
      entry.history?.modelIdentity ??
      (profile ? modelIdentity(profile) : undefined),
    methodFingerprint:
      entry.history?.methodFingerprint ??
      (profile ? methodFingerprint(host, profile) : undefined),
    deterministicIds:
      entry.proposal?.adjudication?.inventory
        .filter(
          (c) => c.deterministic || c.adjudicationStatus === "deterministic",
        )
        .map((c) => c.id)
        .filter((id) => entry.proposal?.result.assignedTermIds.includes(id)) ??
      entry.history?.deterministicIds,
    classificationRevision:
      entry.history?.classificationRevision ?? CLASSIFICATION_REVISION,
    vocabulary: entry.proposal?.result.vocabularyIdentity ?? engine.identity,
    metadataFingerprint: entry.metadata
      ? metadataFingerprint(entry.metadata)
      : undefined,
    configurationFingerprint:
      entry.history?.configurationFingerprint ??
      historyConfiguration(host, engine.identity),
    dateModified: entry.history?.dateModified ?? item.dateModified,
    sourceIDs: entry.proposal?.attachments?.map((a) => a.attachment.id),
    tags: entry.proposal?.result.terms
      .filter((t) => ["direct", "inherited"].includes(t.status))
      .map((t) => ({
        id: t.termId,
        label: engine.get(t.termId)?.label ?? t.termId,
        origin: t.status,
      })),
  };
}
export function historicalChanges(
  entry: BatchEntry,
  current: PublicationMetadata,
  config?: string,
  dateModified?: string,
): string[] {
  const changes: string[] = [];
  if (
    entry.history?.outdated ||
    (entry.history?.metadataFingerprint &&
      entry.history.metadataFingerprint !== metadataFingerprint(current)) ||
    (dateModified &&
      entry.history?.dateModified &&
      dateModified !== entry.history.dateModified)
  )
    changes.push(
      "Publication metadata or known source state changed since classification.",
    );
  if (
    entry.history?.configurationFingerprint &&
    config &&
    entry.history.configurationFingerprint !== config
  )
    changes.push(
      "Saved classification or embedding configuration changed since classification.",
    );
  if (!entry.history?.metadataFingerprint)
    changes.push(
      "Legacy result: original source/configuration fingerprints are unavailable.",
    );
  return changes;
}
export function recordApplication(
  entry: BatchEntry,
  delta: number,
  labels: readonly string[] = [],
  action: "apply" | "undo" = delta < 0 ? "undo" : "apply",
) {
  entry.applied = Math.max(0, entry.applied + delta);
  entry.history = {
    ...entry.history,
    applicationEvents: [
      ...(entry.history?.applicationEvents ?? []),
      {
        timestamp: new Date().toISOString(),
        delta,
        action,
        tags: labels.map((label) => ({
          label,
          id: entry.history?.tags?.find((t) => t.label === label)?.id ?? "",
        })),
      },
    ].slice(-30),
  };
}
