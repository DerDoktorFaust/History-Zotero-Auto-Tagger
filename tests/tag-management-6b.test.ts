import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mkdtemp,
  readFile,
  writeFile,
  rename,
  access,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  TagManager,
  type TagAPI,
  type TagTarget,
  type TagOperation,
} from "../src/application/operations.ts";
import { tagKey, type NativeTag } from "../src/application/service.ts";
import { nativeTagJournal } from "../src/zotero/tag-journal.ts";
import type { Publication } from "../src/pdf/extraction.ts";

function files() {
  const data = new Map<string, string>(),
    writes: { path: string; bytes: number }[] = [];
  let failure: (path: string, value: unknown) => boolean = () => false,
    corrupt = false;
  return {
    data,
    writes,
    setFailure: (f: typeof failure) => {
      failure = f;
    },
    corrupt: () => {
      corrupt = true;
    },
    exists: async (path: string) => data.has(path),
    readJSON: async (path: string) => {
      if (!data.has(path)) throw new Error("missing snapshot");
      return JSON.parse(data.get(path)!);
    },
    writeJSON: async (
      path: string,
      value: unknown,
      options?: { tmpPath: string },
    ) => {
      assert.equal(options?.tmpPath, path + ".tmp");
      if (failure(path, value)) throw new Error("simulated disk failure");
      const json = JSON.stringify(value);
      writes.push({ path, bytes: json.length });
      data.set(path, corrupt ? "{}" : json);
    },
  };
}
function library(
  n = 2,
  tags: NativeTag[] = [
    { tag: "to read", type: 0 },
    { tag: "existing controlled term", type: 1 },
  ],
) {
  const items = new Map<
    number,
    {
      publication: Publication;
      tags: NativeTag[];
      source: string;
      revision: number;
      writable: boolean;
      category: string;
    }
  >();
  for (let id = 1; id <= n; id++)
    items.set(id, {
      publication: {
        id,
        libraryID: 1,
        key: `PUB${id}`,
        title: `Synthetic ${id}`,
      },
      tags: structuredClone(tags),
      source: "source-original",
      revision: 0,
      writable: true,
      category: "publication",
    });
  let saves = 0,
    transactions = 0,
    inside = false;
  const api: TagAPI = {
    libraries: () => [
      { id: 1, name: "Synthetic Personal Library", type: "user" },
      { id: 2, name: "Synthetic Group Library", type: "group", groupID: 42 },
    ],
    publications: async (libraryID) =>
      [...items.values()]
        .filter((i) => i.publication.libraryID === libraryID)
        .map((i) => i.publication),
    snapshot: async (p) => {
      const item = items.get(p.id);
      if (
        !item ||
        item.publication.libraryID !== p.libraryID ||
        item.publication.key !== p.key ||
        !item.writable
      )
        throw new Error("Missing or read-only library/item");
      return {
        publication: structuredClone(item.publication),
        tags: structuredClone(item.tags),
        source: item.source,
        stamp: JSON.stringify([item.source, item.revision, tagKey(item.tags)]),
        category: item.category,
      };
    },
    transaction: async (action) => {
      assert.equal(inside, false);
      inside = true;
      transactions++;
      try {
        return await action();
      } finally {
        inside = false;
      }
    },
    setTags: async (p, tags) => {
      assert.ok(inside);
      const item = items.get(p.id)!;
      item.tags = structuredClone(tags);
      item.revision++;
      saves++;
    },
  };
  return { api, items, saves: () => saves, transactions: () => transactions };
}
function setup(n = 2, tags?: NativeTag[]) {
  const f = files(),
    native = library(n, tags),
    journal = nativeTagJournal("/temporary", f),
    manager = new TagManager(native.api, journal);
  const target = (
    id = 1,
    labels = ["new controlled tag"],
    classificationID = "classification-1",
  ): TagTarget => ({
    publication: native.items.get(id)!.publication,
    expectedSource: "source-original",
    classificationID,
    accepted: labels.map((tag) => ({
      tag,
      type: 0,
      termID: `term.${tag}`,
      vocabulary: "vocabulary-v1",
    })),
  });
  const run = async (
    mode: Parameters<TagManager["prepare"]>[0],
    targets = [target()],
    options = {},
  ) => {
    const op = await manager.prepare(mode, targets, options);
    return manager.execute(op.id);
  };
  return { ...native, f, journal, manager, target, run };
}
async function undo(s: ReturnType<typeof setup>, op: TagOperation) {
  const inverse = await s.manager.undo(op.id);
  await s.manager.execute(inverse.id);
  return inverse;
}

test("6B additive application preserves manual/automatic tags and existing controlled names without claiming them", async () => {
  const s = setup();
  const op = await s.run("add", [
    s.target(1, ["new controlled tag", "to read", "existing controlled term"]),
  ]);
  assert.equal(op.state, "completed");
  assert.equal(s.saves(), 1);
  assert.equal(s.items.get(1)!.tags.length, 3);
  assert.equal(
    s.items.get(1)!.tags.find((t) => t.tag === "existing controlled term")!
      .type,
    1,
  );
  const owner = await s.journal.ownership(s.target().publication);
  assert.deepEqual(
    owner!.tags.map((t) => t.tag),
    ["new controlled tag"],
  );
  const record = await s.journal.record(op.id, 0);
  assert.equal(record.added.length, 1);
  assert.equal(record.retained.length, 2);
  assert.equal(owner!.tags[0]!.classificationID, "classification-1");
  assert.equal(
    await s.manager.applicationState(
      s.target().publication,
      "classification-1",
    ),
    "Applied",
  );
});

test("6B duplicate application avoids redundant native saves and duplicate ownership", async () => {
  const s = setup();
  await s.run("add");
  const op = await s.run("add");
  assert.equal(op.counts.add, 0);
  assert.equal(s.saves(), 1);
  assert.equal(
    (await s.journal.ownership(s.target().publication))!.tags.length,
    1,
  );
});

test("6B replacement removes only proven obsolete generated assignments across vocabulary changes", async () => {
  const s = setup();
  await s.run("add");
  const target = s.target(1, ["replacement tag"], "classification-2");
  target.accepted![0]!.vocabulary = "vocabulary-v2";
  const op = await s.run("replace", [target]);
  assert.deepEqual(
    s.items
      .get(1)!
      .tags.map((t) => t.tag)
      .sort(),
    ["existing controlled term", "replacement tag", "to read"],
  );
  assert.equal(
    await s.manager.applicationState(target.publication, "classification-1"),
    "Replaced",
  );
  assert.equal(
    (await s.journal.record(op.id, 0)).removed[0]!.tag,
    "new controlled tag",
  );
  await undo(s, op);
  assert.ok(s.items.get(1)!.tags.some((t) => t.tag === "new controlled tag"));
  assert.ok(!s.items.get(1)!.tags.some((t) => t.tag === "replacement tag"));
});

test("6B generated removal never infers ownership from vocabulary matches or native tag type", async () => {
  const s = setup();
  const noProof = await s.run("remove_generated", [
    { publication: s.target().publication },
  ]);
  assert.equal(noProof.counts.remove, 0);
  assert.equal(s.saves(), 0);
  await s.run("add");
  const removal = await s.run("remove_generated", [
    { publication: s.target().publication },
  ]);
  assert.equal(removal.counts.remove, 1);
  assert.equal(s.items.get(1)!.tags.length, 2);
  await undo(s, removal);
  assert.equal(s.items.get(1)!.tags.length, 3);
});

test("6B individual and entire-batch undo survive a fresh manager and journal adapter", async () => {
  const s = setup();
  const op = await s.run("add", [s.target(1), s.target(2)]);
  const restarted = new TagManager(s.api, nativeTagJournal("/temporary", s.f));
  const reverse = await restarted.undo(op.id);
  await restarted.execute(reverse.id);
  assert.ok([...s.items.values()].every((i) => i.tags.length === 2));
  assert.equal(
    await restarted.applicationState(
      s.target().publication,
      "classification-1",
    ),
    "Undone or removed",
  );
});

test("6B undo preserves unrelated intervening user tags and reverses still-proven generated assignments", async () => {
  const s = setup();
  const op = await s.run("add");
  s.items.get(1)!.tags.push({ tag: "manual followup", type: 1 });
  s.items.get(1)!.revision++;
  await s.manager.externalChanged(s.target().publication);
  const inverse = await s.manager.undo(op.id);
  const result = await s.manager.execute(inverse.id);
  assert.equal(result.state, "completed");
  assert.ok(s.items.get(1)!.tags.some((t) => t.tag === "manual followup"));
  assert.ok(!s.items.get(1)!.tags.some((t) => t.tag === "new controlled tag"));
});

test("6B later plugin operations touching the same tag prevent an earlier undo from deleting it", async () => {
  const s = setup();
  const first = await s.run("add");
  await s.run("add");
  const inverse = await s.manager.undo(first.id);
  const outcome = await s.manager.execute(inverse.id);
  assert.equal(outcome.state, "completed_with_conflicts");
  assert.ok(s.items.get(1)!.tags.some((t) => t.tag === "new controlled tag"));
});

test("6B stale saved classifications and changed previews do not mutate tags", async () => {
  const s = setup();
  s.items.get(1)!.source = "changed";
  const op = await s.run("add");
  assert.equal(op.state, "completed_with_conflicts");
  assert.equal(s.saves(), 0);
  s.items.get(1)!.source = "source-original";
  const preview = await s.manager.prepare("replace", [s.target()]);
  s.items.get(1)!.tags.push({ tag: "changed after preview", type: 0 });
  s.items.get(1)!.revision++;
  await s.manager.execute(preview.id);
  assert.equal(s.saves(), 0);
});

test("6B selected clearing excludes child categories and preserves exact exclusion tags and original types", async () => {
  const s = setup();
  s.items.get(2)!.category = "attachment";
  await assert.rejects(
    s.manager.prepare("clear_selected", [
      { publication: s.target(2).publication },
    ]),
    /exclude attachments/,
  );
  const op = await s.run(
    "clear_selected",
    [{ publication: s.target().publication }],
    { exclusions: ["to read"] },
  );
  assert.deepEqual(s.items.get(1)!.tags, [{ tag: "to read", type: 0 }]);
  assert.equal(s.items.get(2)!.tags.length, 2);
  await undo(s, op);
  assert.ok(
    s.items
      .get(1)!
      .tags.some((t) => t.tag === "existing controlled term" && t.type === 1),
  );
});

test("6B explicit library clearing includes reported categories and cannot cross personal/group boundaries", async () => {
  const s = setup(4);
  s.items.get(2)!.category = "attachment";
  s.items.get(3)!.category = "note";
  s.items.get(4)!.publication.libraryID = 2;
  const targets = (await s.api.publications(1)).map((publication) => ({
    publication,
  }));
  await assert.rejects(
    s.manager.prepare("clear_library", targets),
    /Explicit library/,
  );
  await assert.rejects(
    s.manager.prepare("clear_library", [s.target(4)], {
      library: s.api.libraries()[0],
    }),
    /exact library scope/,
  );
  const op = await s.run("clear_library", targets, {
    library: s.api.libraries()[0],
    exclusions: ["to read"],
  });
  assert.deepEqual(op.counts.categories, {
    publication: 1,
    attachment: 1,
    note: 1,
  });
  assert.equal(s.items.get(4)!.tags.length, 2);
  assert.ok([1, 2, 3].every((id) => s.items.get(id)!.tags.length === 1));
});

test("6B read-only or inaccessible items block snapshot creation before any changes", async () => {
  const s = setup();
  s.items.get(2)!.writable = false;
  await assert.rejects(
    s.manager.prepare("clear_selected", [s.target(1), s.target(2)]),
    /read-only/,
  );
  assert.equal(s.saves(), 0);
});

test("6B snapshot write failure and failed readback verification prevent destructive execution", async () => {
  const s = setup();
  s.f.setFailure((path) => path.includes("publication-"));
  await assert.rejects(s.manager.prepare("clear_selected", [s.target()]));
  assert.equal(s.saves(), 0);
  s.f.setFailure(() => false);
  s.f.corrupt();
  await assert.rejects(
    s.manager.prepare("clear_selected", [s.target()]),
    /verification failed/,
  );
  assert.equal(s.saves(), 0);
});

test("6B portable pre-removal snapshots restore missing assignments and native types without overwriting current tags", async () => {
  const s = setup();
  const op = await s.run("clear_selected", [
    { publication: s.target().publication },
  ]);
  let json = "";
  for await (const chunk of s.manager.exportSnapshot(op.id, 1)) json += chunk;
  s.items.get(1)!.tags.push({ tag: "new manual tag", type: 0 });
  s.items.get(1)!.revision++;
  const restore = await s.manager.restore(JSON.parse(json), 1);
  await s.manager.execute(restore.id);
  assert.equal(s.items.get(1)!.tags.length, 3);
  assert.ok(
    s.items
      .get(1)!
      .tags.some((t) => t.tag === "existing controlled term" && t.type === 1),
  );
  assert.equal(
    (await s.journal.ownership(s.target().publication))!.tags.length,
    0,
  );
  await assert.rejects(
    s.manager.restore(JSON.parse(json), 2),
    /different library/,
  );
});

test("6B restore preserves a recreated tag with a different native type and reports the conflict", async () => {
  const s = setup();
  const op = await s.run("clear_selected");
  let json = "";
  for await (const part of s.manager.exportSnapshot(op.id, 1)) json += part;
  s.items.get(1)!.tags.push({ tag: "existing controlled term", type: 0 });
  s.items.get(1)!.revision++;
  const restore = await s.manager.restore(JSON.parse(json), 1);
  const result = await s.manager.execute(restore.id);
  assert.equal(result.state, "completed_with_conflicts");
  assert.equal(
    s.items.get(1)!.tags.find((t) => t.tag === "existing controlled term")!
      .type,
    0,
  );
});

test("6B interrupted application after native save cannot invent exclusive ownership or erase uncertain additions", async () => {
  const s = setup();
  const op = await s.manager.prepare("add", [s.target()]);
  s.f.setFailure(
    (path, value) =>
      path.includes("publication-") &&
      (value as { status?: string }).status === "committed",
  );
  await assert.rejects(s.manager.execute(op.id));
  assert.equal(s.saves(), 1);
  s.f.setFailure(() => false);
  const restarted = new TagManager(s.api, nativeTagJournal("/temporary", s.f));
  await restarted.recover();
  const completed = await restarted.execute(op.id);
  assert.equal(completed.state, "completed_with_conflicts");
  assert.equal(s.saves(), 1);
  assert.equal(
    (await s.journal.ownership(s.target().publication))!.tags.length,
    0,
  );
  const reverse = await restarted.undo(op.id);
  await restarted.execute(reverse.id);
  assert.ok(s.items.get(1)!.tags.some((t) => t.tag === "new controlled tag"));
});

test("6B interrupted destructive clearing recovers the durable pre-removal snapshot for undo", async () => {
  const s = setup();
  const op = await s.manager.prepare("clear_selected", [s.target()]);
  s.f.setFailure(
    (path, value) =>
      path.includes("publication-") &&
      (value as { status?: string }).status === "committed",
  );
  await assert.rejects(s.manager.execute(op.id));
  assert.equal(s.items.get(1)!.tags.length, 0);
  s.f.setFailure(() => false);
  const reverse = await s.manager.undo(op.id);
  await s.manager.execute(reverse.id);
  assert.deepEqual(s.items.get(1)!.tags, [
    { tag: "to read", type: 0 },
    { tag: "existing controlled term", type: 1 },
  ]);
});

test("6B committed journal with a missing ownership checkpoint is reconciled without repeating native saves", async () => {
  const s = setup();
  const op = await s.manager.prepare("add", [s.target()]);
  s.f.setFailure((path) => path.includes("owner-"));
  await assert.rejects(s.manager.execute(op.id));
  s.f.setFailure(() => false);
  await s.manager.execute(op.id);
  assert.equal(s.saves(), 1);
  assert.equal(
    (await s.journal.ownership(s.target().publication))!.tags.length,
    1,
  );
});

test("6B cancellation preserves committed work, permits explicit continuation and leaves startup read-only", async () => {
  const s = setup();
  const op = await s.manager.prepare("add", [s.target(1), s.target(2)]);
  const stop = s.manager.subscribe(() => {
    if (s.manager.current?.done === 1) s.manager.cancel();
  });
  const cancelled = await s.manager.execute(op.id);
  stop();
  assert.equal(cancelled.state, "cancelled");
  assert.equal(s.saves(), 1);
  const restarted = new TagManager(s.api, nativeTagJournal("/temporary", s.f));
  await restarted.recover();
  assert.equal(s.saves(), 1);
  await restarted.execute(op.id);
  assert.equal(s.saves(), 2);
});

test("6B overlapping tag workers are prevented even across manager instances", async () => {
  const s = setup(),
    op = await s.manager.prepare("add", [s.target()]);
  let release!: () => void;
  const blocked = new Promise<void>((r) => {
    release = r;
  });
  const running = s.manager.execute(op.id, () => blocked);
  const other = new TagManager(s.api, s.journal);
  await assert.rejects(
    other.prepare("remove_generated", [s.target()]),
    /Another tag-changing/,
  );
  release();
  await running;
});

test("6B changing exclusions reuses the durable preview and performs no native writes until confirmed", async () => {
  const s = setup(),
    op = await s.manager.prepare("clear_selected", [s.target()]);
  const excluded = await s.manager.exclusions(op.id, ["to read"]);
  assert.equal(s.saves(), 0);
  assert.equal(excluded.counts.remove, 1);
  await s.manager.execute(op.id);
  assert.deepEqual(s.items.get(1)!.tags, [{ tag: "to read", type: 0 }]);
});

test("6B undo skips missing/read-only publications while reversing the safe portions of a batch", async () => {
  const s = setup();
  const op = await s.run("add", [s.target(1), s.target(2)]);
  s.items.get(2)!.writable = false;
  const reverse = await s.manager.undo(op.id);
  const result = await s.manager.execute(reverse.id);
  assert.equal(result.state, "completed_with_conflicts");
  assert.equal(s.items.get(1)!.tags.length, 2);
  assert.equal(s.items.get(2)!.tags.length, 3);
});

test("6B application records support saved-result reapplication and leave embedding/classification storage untouched", async () => {
  const s = setup();
  s.f.data.set(
    "/temporary/history-auto-tagger-document-embeddings.json",
    "CACHED_VECTORS",
  );
  s.f.data.set(
    "/temporary/history-auto-tagger-batch-classification-1.json",
    "SAVED_CLASSIFICATION",
  );
  await s.run("add");
  await s.run("remove_generated");
  assert.equal(
    await s.manager.applicationState(
      s.target().publication,
      "classification-1",
    ),
    "Undone or removed",
  );
  await s.run("add");
  assert.equal(
    await s.manager.applicationState(
      s.target().publication,
      "classification-1",
    ),
    "Applied",
  );
  assert.equal(
    s.f.data.get("/temporary/history-auto-tagger-document-embeddings.json"),
    "CACHED_VECTORS",
  );
  assert.equal(
    s.f.data.get("/temporary/history-auto-tagger-batch-classification-1.json"),
    "SAVED_CLASSIFICATION",
  );
  assert.ok(
    s.f.writes.every((w) => w.path.includes("history-auto-tagger-tags-")),
  );
});

test("6B real temporary journal snapshots survive a fresh adapter with verified atomic rename", async () => {
  const directory = await mkdtemp(join(tmpdir(), "autotagger-6b-")),
    native = library(1);
  const f = {
    exists: async (p: string) => {
      try {
        await access(p);
        return true;
      } catch {
        return false;
      }
    },
    readJSON: async (p: string) => JSON.parse(await readFile(p, "utf8")),
    writeJSON: async (
      p: string,
      value: unknown,
      options: { tmpPath: string },
    ) => {
      await writeFile(options.tmpPath, JSON.stringify(value));
      await rename(options.tmpPath, p);
    },
  };
  try {
    const manager = new TagManager(native.api, nativeTagJournal(directory, f));
    const op = await manager.prepare("clear_selected", [
      { publication: native.items.get(1)!.publication },
    ]);
    await manager.execute(op.id);
    const restarted = new TagManager(
      native.api,
      nativeTagJournal(directory, f),
    );
    const reverse = await restarted.undo(op.id);
    await restarted.execute(reverse.id);
    assert.equal(native.items.get(1)!.tags.length, 2);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("6B synthetic 5000-publication / 350000-assignment clear has linear bounded writes and transactions", async () => {
  const heap = process.memoryUsage().heapUsed,
    base = Array.from({ length: 70 }, (_, i) => ({
      tag: `Synthetic tag ${i}`,
      type: i % 2,
    }));
  const s = setup(5000, base),
    targets = [...s.items.values()].map((i) => ({
      publication: i.publication,
    }));
  const op = await s.manager.prepare("clear_selected", targets, {
    exclusions: ["Synthetic tag 0"],
  });
  assert.equal(op.counts.remove, 345000);
  assert.equal(op.counts.preserve, 5000);
  const result = await s.manager.execute(op.id);
  assert.equal(result.counts.committed, 5000);
  assert.equal(s.saves(), 5000);
  assert.equal(s.transactions(), 5000);
  assert.ok([...s.items.values()].every((i) => i.tags.length === 1));
  assert.equal(s.f.data.size, 10002);
  assert.ok(s.f.writes.length <= 15010);
  assert.ok(
    s.f.writes.filter(
      (w) => !w.path.includes("publication-") && !w.path.includes("owner-"),
    ).length < 10,
  );
  assert.ok(
    s.f.writes.reduce((sum, w) => sum + w.bytes, 0) < 160 * 1024 * 1024,
  );
  assert.ok(process.memoryUsage().heapUsed - heap < 384 * 1024 * 1024);
});

test("6B a corrupted publication snapshot or ownership checksum cannot authorize removal", async () => {
  const s = setup();
  await s.run("add");
  const ownerPath = [...s.f.data.keys()].find((p) => p.includes("owner-"))!;
  const original = JSON.parse(s.f.data.get(ownerPath)!);
  original.tags.push({ tag: "to read", type: 0 });
  s.f.data.set(ownerPath, JSON.stringify(original));
  await assert.rejects(
    s.manager.prepare("remove_generated", [s.target()]),
    /checksum mismatch/,
  );
  assert.equal(s.saves(), 1);
  const fresh = setup(),
    op = await fresh.manager.prepare("clear_selected", [fresh.target()]);
  const recordPath = [...fresh.f.data.keys()].find((p) =>
    p.includes("publication-"),
  )!;
  const record = JSON.parse(fresh.f.data.get(recordPath)!);
  record.after = [];
  record.before.tags = [];
  fresh.f.data.set(recordPath, JSON.stringify(record));
  await assert.rejects(fresh.manager.execute(op.id), /checksum mismatch/);
  assert.equal(fresh.saves(), 0);
});

test("6B original attachment snapshots are checked again at execution and after restart", async () => {
  const s = setup();
  let changed = false;
  s.api.validateTarget = async (target) => {
    if (target.expectedSources && changed)
      throw new Error("attachment modified");
  };
  const target = s.target();
  target.expectedSources = {
    complete: true,
    fingerprint: "original-attachment-stats",
  };
  const op = await s.manager.prepare("add", [target]);
  changed = true;
  const restarted = new TagManager(s.api, nativeTagJournal("/temporary", s.f));
  const result = await restarted.execute(op.id);
  assert.equal(result.state, "completed_with_conflicts");
  assert.equal(s.saves(), 0);
});

test("6B a lost clearing checkpoint can restore previously generated tags without confusing the earlier owner with a later edit", async () => {
  const s = setup();
  await s.run("add");
  const op = await s.manager.prepare("clear_selected", [s.target()]);
  s.f.setFailure(
    (path, value) =>
      path.includes("publication-") &&
      (value as { status?: string }).status === "committed",
  );
  await assert.rejects(s.manager.execute(op.id));
  s.f.setFailure(() => false);
  const reverse = await s.manager.undo(op.id);
  await s.manager.execute(reverse.id);
  assert.equal(s.items.get(1)!.tags.length, 3);
});

test("6B an old interrupted operation cannot overwrite the ownership of a later tag operation", async () => {
  const s = setup(),
    first = await s.manager.prepare("add", [s.target(1), s.target(2)]);
  const stop = s.manager.subscribe(() => {
    if (s.manager.current?.done === 1) s.manager.cancel();
  });
  await s.manager.execute(first.id);
  stop();
  const later = await s.run("add", [s.target(1)]);
  await s.manager.execute(first.id);
  assert.equal(
    (await s.journal.ownership(s.target().publication))!.operationID,
    later.id,
  );
});

test("6B application projections distinguish current classification from removed/replaced tags without model requests", async () => {
  const { HistoryStatusIndex } = await import(
    "../src/zotero/history-column.ts"
  );
  const s = setup();
  const entry = {
    ...s.target().publication,
    status: "Completed" as const,
    approved: 1,
    applied: 1,
  };
  const index = new HistoryStatusIndex((libraryID, key, jobID) =>
    s.manager.cachedState(libraryID, key, jobID),
  );
  index.replace([
    {
      id: "classification-1",
      timestamp: "2026-12-27",
      pluginVersion: "test",
      model: "mock",
      elapsedMs: 0,
      finished: true,
      entries: [entry],
    },
  ]);
  await s.run("add");
  assert.equal(index.status(s.target().publication), "Tagged");
  await s.run("remove_generated");
  assert.equal(index.status(s.target().publication), "Tags removed");
  const restarted = new TagManager(s.api, nativeTagJournal("/temporary", s.f));
  await restarted.preload([s.target().publication]);
  assert.equal(
    restarted.cachedState(1, s.target().publication.key, "classification-1"),
    "Undone or removed",
  );
  await s.run("add");
  assert.equal(index.status(s.target().publication), "Tagged");
});

test("6B replacement can deliberately apply a reviewed empty classification without claiming manual tags", async () => {
  const s = setup();
  await s.run("add");
  const target = s.target(1, [], "classification-empty");
  const result = await s.run("replace", [target]);
  assert.equal(result.counts.actualRemove, 1);
  assert.equal(s.items.get(1)!.tags.length, 2);
  assert.equal(
    await s.manager.applicationState(
      target.publication,
      "classification-empty",
    ),
    "Applied",
  );
});

test("6B exact external tag notifications revoke a remove/re-add ownership claim even when the final name/type is identical", async () => {
  const s = setup(),
    op = await s.run("add");
  await s.manager.externalChanged(s.target().publication, [
    "new controlled tag",
  ]);
  const inverse = await s.manager.undo(op.id),
    result = await s.manager.execute(inverse.id);
  assert.equal(result.state, "completed_with_conflicts");
  assert.ok(s.items.get(1)!.tags.some((t) => t.tag === "new controlled tag"));
});

test("6B resuming a committed portion never recreates an ownership claim revoked by a later external edit", async () => {
  const s = setup(),
    op = await s.manager.prepare("add", [s.target(1), s.target(2)]);
  const stop = s.manager.subscribe(() => {
    if (s.manager.current?.done === 1) s.manager.cancel();
  });
  await s.manager.execute(op.id);
  stop();
  await s.manager.externalChanged(s.target().publication, [
    "new controlled tag",
  ]);
  await s.manager.execute(op.id);
  assert.equal(
    (await s.journal.ownership(s.target().publication))!.tags.length,
    0,
  );
  const inverse = await s.manager.undo(op.id);
  await s.manager.execute(inverse.id);
  assert.ok(s.items.get(1)!.tags.some((t) => t.tag === "new controlled tag"));
  assert.ok(!s.items.get(2)!.tags.some((t) => t.tag === "new controlled tag"));
});

test("6B an exact external edit invalidates a destructive preview even when native names and types did not change", async () => {
  const s = setup();
  await s.run("add");
  const op = await s.manager.prepare("remove_generated", [
    { publication: s.target().publication },
  ]);
  await s.manager.externalChanged(s.target().publication, [
    "new controlled tag",
  ]);
  const result = await s.manager.execute(op.id);
  assert.equal(result.state, "completed_with_conflicts");
  assert.ok(s.items.get(1)!.tags.some((t) => t.tag === "new controlled tag"));
});

test("6B ownership compare-and-save preserves a newer provenance checkpoint instead of overwriting it", async () => {
  const s = setup();
  await s.run("add");
  const original = (await s.journal.ownership(s.target().publication))!;
  const newer = structuredClone(original);
  newer.tags = [];
  newer.touched = { "new controlled tag": "external-edit" };
  await s.journal.saveOwnership(newer, original);
  await assert.rejects(
    s.journal.saveOwnership(original, original),
    /Ownership changed during checkpointing/,
  );
  assert.equal(
    (await s.journal.ownership(s.target().publication))!.tags.length,
    0,
  );
});
