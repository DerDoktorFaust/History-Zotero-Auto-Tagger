import { ClassificationManager } from "./classification-manager.ts";
import type { BatchStorage } from "../batch.ts";
import type { HistorySummary } from "../history/records.ts";
import type { PromptService } from "./api.ts";
export function filterHistory(
  jobs: HistorySummary[],
  query: string,
  sort: string,
): HistorySummary[] {
  const text = query.trim().toLocaleLowerCase();
  return jobs
    .filter((j) =>
      [
        j.id,
        j.timestamp,
        j.model,
        ...j.entries.map((e) => `Library ${e.libraryID}: ${e.title}`),
      ]
        .join(" ")
        .toLocaleLowerCase()
        .includes(text),
    )
    .sort((a, b) =>
      sort === "oldest"
        ? a.timestamp.localeCompare(b.timestamp)
        : sort === "model"
          ? a.model.localeCompare(b.model)
          : b.timestamp.localeCompare(a.timestamp),
    );
}
export async function openHistoryWindow(
  parent: Window,
  rootURI: string,
  storage: BatchStorage,
  prompt: PromptService,
  open: (id: string) => Promise<void>,
  manageTags?: () => Promise<void>,
) {
  const manager = new ClassificationManager({
    rootURI,
    storage,
    prompt,
    onOpen: open,
    tags: manageTags,
  });
  await manager.open(parent, "history");
  return { close: () => manager.close() };
}
