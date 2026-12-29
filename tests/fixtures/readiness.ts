import assert from "node:assert/strict";
import { access, readFile, writeFile, rename, rm } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import type { Batch } from "../../src/batch.ts";
import { queueSnapshot } from "../../src/persistent-queue.ts";
import { newProfile } from "../../src/llm/profiles.ts";
import { semanticDefaults } from "../../src/semantic/settings.ts";
import { readAdmissionLimits } from "../../src/classification/adaptive.ts";
import { CLASSIFICATION_REVISION } from "../../src/history/batch-selection.ts";
import { engine } from "./batch.ts";

export function readinessBatch(id: string, n = 3): Batch {
  return {
    version: 1,
    id,
    pluginVersion: "synthetic-8a",
    timestamp: new Date().toISOString(),
    elapsedMs: 0,
    finished: false,
    rejected: [],
    entries: Array.from({ length: n }, (_, i) => ({
      id: i + 1,
      libraryID: 1,
      key: `PUB${i + 1}`,
      title: `Synthetic ${i + 1}`,
      status: "Queued",
      applied: 0,
    })),
    queue: {
      version: 1,
      state: "queued",
      snapshot: queueSnapshot({
        inference: { ...newProfile(id), modelIdentifier: `model-${id}` },
        embedding: { ...semanticDefaults },
        admission: readAdmissionLimits({ get: () => undefined }),
        vocabulary: engine.identity,
        revision: CLASSIFICATION_REVISION,
        diagnostics: false,
      }),
    },
  };
}

/** Real temporary-directory atomic I/O; injectable failures occur before replacement. */
export function readinessFiles() {
  const writes = new Map<string, number>();
  let bytes = 0,
    writeMs = 0,
    reads = 0;
  let failure: (p: string, v: unknown) => boolean = () => false;
  return {
    writes,
    metrics: () => ({
      writes: [...writes.values()].reduce((a, b) => a + b, 0),
      bytes,
      writeMs,
      reads,
    }),
    fail: (f: typeof failure) => {
      failure = f;
    },
    exists: async (p: string) => {
      try {
        await access(p);
        return true;
      } catch {
        return false;
      }
    },
    readJSON: async (p: string) => {
      reads++;
      return JSON.parse(await readFile(p, "utf8"));
    },
    writeJSON: async (p: string, v: unknown, options?: { tmpPath: string }) => {
      assert.equal(options?.tmpPath, p + ".tmp");
      if (failure(p, v)) throw new Error("8A injected persistence failure");
      const start = performance.now(),
        json = JSON.stringify(v);
      await writeFile(p + ".tmp", json);
      await rename(p + ".tmp", p);
      writeMs += performance.now() - start;
      bytes += Buffer.byteLength(json);
      writes.set(p, (writes.get(p) ?? 0) + 1);
    },
    remove: async (p: string) => {
      await rm(p, { force: true });
    },
  };
}

export const readinessVocabulary = (version: string) =>
  JSON.stringify({
    schema_version: "1.1.0",
    vocabulary_version: version,
    name: "Phase 8A synthetic vocabulary",
    created: "2026-12-28",
    description: "Stress fixture",
    status: "custom",
    classification_rules: ["Use independent substantive evidence."],
    facets: [
      {
        id: "subject",
        name: "Subjects",
        definition: "Synthetic subjects",
        assignment_rule: "Substantive evidence",
      },
    ],
    term_count: 1800,
    terms: Array.from({ length: 1800 }, (_, i) => ({
      id: `topic.t${i}`,
      label: `Synthetic term ${i}`,
      facet: "subject",
      definition: `Synthetic subject ${i}`,
      scope_note: "Synthetic independent term",
      aliases: [],
      broader: [],
      implies: [],
      related: [],
      authority_refs: [],
    })),
    contextual_search_expressions: [],
  });
