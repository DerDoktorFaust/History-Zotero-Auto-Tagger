import type { Batch, BatchQueue } from "../batch.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import {
  ClassificationManager,
  type BatchActions,
} from "./classification-manager.ts";

export type { BatchActions } from "./classification-manager.ts";
/** Compatibility entry point; the batch surface is now the same manager UI. */
export async function openBatchWindow(
  parent: Window,
  rootURI: string,
  batch: Batch,
  queue: BatchQueue | undefined,
  _engine: VocabularyEngine,
  actions: BatchActions,
) {
  const manager = new ClassificationManager({ rootURI });
  manager.attach({ batch, queue, actions });
  await manager.open(parent);
  return { refresh: () => manager.refresh(), close: () => manager.close() };
}
