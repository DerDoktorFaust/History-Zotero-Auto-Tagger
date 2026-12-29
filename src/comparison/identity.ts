import type { ConnectionProfile } from "../llm/profiles.ts";
import type { Batch, BatchEntry } from "../batch.ts";
import { endpoint } from "../llm/settings.ts";
import { historyFingerprint, publicSettings } from "../history/records.ts";

/** Observed identifiers are aliases, never a claim about undisclosed weights. */
export interface ModelIdentity {
  profileID: string;
  connection: string;
  backend: string;
  endpoint: string;
  model: string;
  revision: string | null;
  responseModels?: string[];
  backendFingerprints?: string[];
  revisions?: string[];
  configuration: string;
}
export function modelIdentity(profile: ConnectionProfile): ModelIdentity {
  const safe = publicSettings(profile);
  return {
    profileID: profile.id,
    connection: profile.connectionName,
    backend: profile.provider,
    endpoint: safe.apiBaseURL,
    model: profile.modelIdentifier,
    revision: null,
    configuration: historyFingerprint([profile.id, safe]),
  };
}
/** Whitelist only public model metadata already present in a chat response. */
export function observeModel(
  identity: ModelIdentity | undefined,
  body: unknown,
) {
  if (!identity || !body || typeof body !== "object") return;
  const value = body as Record<string, unknown>;
  const add = (
    key: "responseModels" | "backendFingerprints" | "revisions",
    raw: unknown,
  ) => {
    if (
      typeof raw !== "string" ||
      !raw ||
      raw.length > 500 ||
      /[\p{Cc}]/u.test(raw)
    )
      return;
    identity[key] = [...new Set([...(identity[key] ?? []), raw])].sort();
  };
  add("responseModels", value.model);
  add("backendFingerprints", value.system_fingerprint);
  add("revisions", value.model_revision);
  identity.revision =
    identity.revisions?.length === 1 ? identity.revisions[0]! : null;
}
export function publicModelIdentity(
  value: ModelIdentity | null | undefined,
): ModelIdentity | null {
  if (!value) return null;
  let base = "";
  try {
    base = endpoint(value.endpoint).base;
  } catch {
    /* Unsafe endpoints omitted. */
  }
  return {
    profileID: value.profileID,
    connection: value.connection,
    backend: value.backend,
    endpoint: base,
    model: value.model,
    revision: value.revision,
    configuration: value.configuration,
    ...(value.responseModels ? { responseModels: value.responseModels } : {}),
    ...(value.backendFingerprints
      ? { backendFingerprints: value.backendFingerprints }
      : {}),
    ...(value.revisions ? { revisions: value.revisions } : {}),
  };
}
export function resultIdentity(
  batch: Pick<Batch, "id" | "timestamp" | "queue">,
  entry: BatchEntry,
) {
  const vocabulary =
    entry.history?.vocabulary ?? entry.proposal?.result.vocabularyIdentity;
  const source = entry.history?.sourceSnapshot;
  return {
    jobID: batch.id,
    libraryID: entry.libraryID,
    key: entry.key,
    date: entry.completedAt ?? batch.timestamp,
    model: publicModelIdentity(
      entry.history?.modelIdentity ??
        (batch.queue ? modelIdentity(batch.queue.snapshot.inference) : null),
    ),
    configuredModel: entry.proposal?.model ?? null,
    consolidation: entry.history?.consolidation
      ? {
          comparisonID: entry.history.consolidation.comparisonID,
          strategy: entry.history.consolidation.strategy,
          sourceResults: entry.history.consolidation.sourceResults ?? [
            ...new Set(Object.values(entry.history.consolidation.terms).flat()),
          ],
        }
      : null,
    vocabulary: vocabulary
      ? {
          id: vocabulary.id,
          name: vocabulary.name,
          version: vocabulary.version,
          fingerprint: vocabulary.fingerprint,
        }
      : null,
    algorithm: entry.history?.classificationRevision ?? null,
    settings: entry.history?.configurationFingerprint ?? null,
    method: entry.history?.methodFingerprint ?? null,
    metadata: entry.history?.metadataFingerprint ?? null,
    source: source
      ? { fingerprint: source.fingerprint, complete: source.complete }
      : null,
  };
}
