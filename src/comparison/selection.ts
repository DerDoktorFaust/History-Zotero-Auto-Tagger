import type { HistorySummary } from "../history/records.ts";
import {
  assessFreshness,
  publicationKey,
  type PreflightRow,
  type PreviousClassification,
} from "../history/batch-selection.ts";
import type { ModelIdentity } from "./identity.ts";
import { completed } from "./model.ts";

/** Index once; prefer any compatible completion over a later failed attempt. */
export function modelResults(jobs: HistorySummary[], model: ModelIdentity) {
  const index = new Map<string, PreviousClassification[]>();
  for (const job of [...jobs].sort((a, b) =>
    b.timestamp.localeCompare(a.timestamp),
  ))
    for (const entry of job.entries) {
      const identity = entry.modelIdentity ?? job.modelIdentity;
      if (
        !identity ||
        identity.profileID !== model.profileID ||
        identity.endpoint !== model.endpoint ||
        identity.backend !== model.backend ||
        identity.model !== model.model
      )
        continue;
      const key = publicationKey(entry),
        rows = index.get(key) ?? [];
      rows.push({ jobID: job.id, timestamp: job.timestamp, entry });
      index.set(key, rows);
    }
  return index;
}
export function modelPreflight(
  item: Pick<PreflightRow, "id" | "libraryID" | "key" | "title">,
  results: Map<string, PreviousClassification[]>,
  current: Parameters<typeof assessFreshness>[2],
): PreflightRow {
  const rows = results.get(publicationKey(item)) ?? [];
  for (const previous of rows) {
    const row = assessFreshness(item, previous, current);
    if (row.freshness === "unchanged" && completed(previous.entry.status))
      return row;
  }
  return assessFreshness(item, rows[0], current);
}
