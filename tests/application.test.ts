import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import { ClassificationReview } from "../src/review/state.ts";
import { tagSummary, sortedLabels } from "../src/review/summary.ts";
import {
  TagApplication,
  formatApplication,
  tagKey,
  type TagStore,
  type ItemSnapshot,
} from "../src/application/service.ts";
import type { Publication } from "../src/pdf/extraction.ts";
const engine = new VocabularyEngine(
  readFileSync(
    new URL("../vocabulary/scholarly-vocabulary.json", import.meta.url),
    "utf8",
  ),
);
const publication = {
  id: 1,
  libraryID: 1,
  key: "APP00001",
  title: "Synthetic historical publication",
};
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
class Store implements TagStore {
  data: ItemSnapshot;
  changes = 0;
  fail = false;
  corrupt = false;
  writable = true;
  beforeTransaction?: () => void;
  constructor(pub = publication) {
    this.data = {
      publication: { ...pub },
      revision: "0",
      content: "metadata-original",
      tags: [
        { tag: "Germany", type: 1 },
        { tag: "Existing", type: 0 },
      ],
    };
  }
  async snapshot(pub: Publication) {
    if (
      !this.writable ||
      pub.id !== this.data.publication.id ||
      pub.libraryID !== this.data.publication.libraryID ||
      pub.key !== this.data.publication.key
    )
      throw new Error("Item not writable or identity changed");
    return clone(this.data);
  }
  async transaction<T>(action: () => Promise<T>): Promise<T> {
    this.beforeTransaction?.();
    const before = clone(this.data);
    try {
      return await action();
    } catch (error) {
      this.data = before;
      throw error;
    }
  }
  async change(
    _pub: Publication,
    additions: readonly string[],
    removals: readonly string[],
  ) {
    this.changes++;
    for (const tag of additions) {
      if (!this.data.tags.some((t) => t.tag === tag))
        this.data.tags.push({ tag, type: 0 });
      if (this.fail) throw new Error("Injected transaction failure");
    }
    this.data.tags = this.data.tags.filter((t) => !removals.includes(t.tag));
    this.data.revision = String(Number(this.data.revision) + 1);
    if (this.corrupt) this.data.content = "unexpected metadata mutation";
  }
}
function fixture(pub = publication) {
  const store = new Store(pub);
  const result = engine.evaluate({
    publication: pub,
    decisions: [
      {
        termId: "geo.bavaria",
        status: "direct",
        rationale: "Subject",
        evidence: ["Synthetic title"],
      },
      {
        termId: "subject.racial-citizenship",
        status: "uncertain",
        rationale: "Unresolved",
        evidence: [],
      },
      {
        termId: "geo.france",
        status: "rejected",
        rationale: "Not supported",
        evidence: [],
      },
    ],
    proposedMissingConcepts: [
      { label: "Not a canonical tag", rationale: "Suggestion", evidence: [] },
    ],
  });
  const review = new ClassificationReview(
    engine,
    result,
    store.data.tags.map((t) => t.tag),
  );
  const app = new TagApplication(engine, store, store.data, review);
  return { store, review, app };
}
test("summary is alphabetical, complete, deduplicated and keeps uncertainty separate", () => {
  const { review } = fixture();
  let summary = tagSummary(review, engine);
  assert.deepEqual(summary.labels, sortedLabels(summary.labels));
  assert.equal(summary.labels.length, new Set(summary.labels).size);
  assert.ok(
    summary.labels.includes("Bavaria") && summary.labels.includes("Germany"),
  );
  assert.equal(summary.direct, 1);
  assert.ok(summary.inherited > 0);
  assert.ok(
    summary.uncertain.includes(engine.get("subject.racial-citizenship")!.label),
  );
  review.decide(publication, ["geo.bavaria"], "rejected");
  summary = tagSummary(review, engine);
  assert.equal(summary.labels.length, 0);
  review.reset(publication);
  review.acceptAll(publication);
  assert.ok(tagSummary(review, engine).accepted.includes("Bavaria"));
});
test("application previews exact canonical additions, preserves tag types, verifies persistence", async () => {
  const { store, review, app } = fixture();
  review.acceptAll(publication);
  const original = clone(store.data.tags);
  const plan = await app.preview();
  assert.equal(store.changes, 0);
  assert.ok(plan.additions.includes("Bavaria"));
  assert.deepEqual(plan.alreadyPresent, ["Germany"]);
  assert.ok(
    plan.unresolved.includes(engine.get("subject.racial-citizenship")!.label),
  );
  const receipt = await app.apply(plan);
  assert.deepEqual(receipt.added, sortedLabels(plan.additions));
  for (const tag of original)
    assert.ok(
      store.data.tags.some((t) => t.tag === tag.tag && t.type === tag.type),
    );
  assert.ok(store.data.tags.some((t) => t.tag === "Bavaria" && t.type === 0));
  assert.ok(
    !store.data.tags.some(
      (t) =>
        t.tag === "France" ||
        t.tag === "Not a canonical tag" ||
        t.tag === engine.get("subject.racial-citizenship")!.label,
    ),
  );
  const report = formatApplication(receipt).split("\n");
  assert.match(report[0]!, /^Tags actually added:/);
  assert.match(report[1]!, /Accepted tags already present: Germany/);
  assert.match(report[2]!, /Number of tags added:/);
  assert.match(report[3]!, /Unresolved terms not applied:/);
});
test("pending and rejected terms never become accepted; manually resolved uncertainty may apply", async () => {
  const { store, review, app } = fixture();
  const empty = await app.apply(await app.preview());
  assert.equal(empty.count, 0);
  assert.equal(store.changes, 0);
  review.decide(publication, ["subject.racial-citizenship"], "accepted");
  const receipt = await app.apply(await app.preview());
  assert.ok(
    receipt.added.includes(engine.get("subject.racial-citizenship")!.label),
  );
  assert.ok(!receipt.added.includes("Bavaria"));
});
test("repeated application is an idempotent no-op; immediate undo remains specific", async () => {
  const { store, review, app } = fixture();
  review.acceptAll(publication);
  const before = tagKey(store.data.tags);
  const first = await app.apply(await app.preview());
  const second = await app.apply(await app.preview());
  assert.equal(second.count, 0);
  assert.equal(store.changes, 1);
  assert.ok(second.alreadyPresent.includes("Bavaria"));
  assert.deepEqual(await app.undo(), first.added);
  assert.equal(tagKey(store.data.tags), before);
  assert.equal(app.canUndo, false);
  await assert.rejects(app.undo(), /No tag application/);
  assert.ok((await app.apply(await app.preview())).count > 0);
});
test("stale item, permission and library changes are refused without writes", async () => {
  for (const mutate of [
    (s: Store) => {
      s.data.revision = "changed";
    },
    (s: Store) => {
      s.writable = false;
    },
    (s: Store) => {
      s.data.publication.libraryID = 2;
    },
    (s: Store) => {
      s.data.publication.key = "OTHER";
    },
  ]) {
    const { store, review, app } = fixture();
    review.acceptAll(publication);
    mutate(store);
    await assert.rejects(app.preview());
    assert.equal(store.changes, 0);
  }
});
test("changes after preview, mutated previews, and review decisions changing during a queued transaction are refused", async () => {
  const { store, review, app } = fixture();
  review.acceptAll(publication);
  const plan = await app.preview();
  await assert.rejects(app.apply({ ...plan }), /Preview|preview/);
  store.data.revision = "changed";
  await assert.rejects(app.apply(plan), /Stale preview/);
  assert.equal(store.changes, 0);
  const next = fixture();
  next.review.acceptAll(publication);
  const p = await next.app.preview();
  next.store.beforeTransaction = () => {
    next.review.reset(publication);
  };
  await assert.rejects(next.app.apply(p), /Review changed/);
  assert.equal(next.store.changes, 0);
});
test("partial native failure and verification failures roll back the complete tag set", async () => {
  for (const kind of ["fail", "corrupt"] as const) {
    const { store, review, app } = fixture();
    review.acceptAll(publication);
    const before = clone(store.data);
    store[kind] = true;
    await assert.rejects(app.apply(await app.preview()));
    assert.deepEqual(store.data, before);
    assert.equal(app.canUndo, false);
  }
});
test("undo refuses intervening edits and never removes pre-existing tags", async () => {
  const { store, review, app } = fixture();
  review.acceptAll(publication);
  await app.apply(await app.preview());
  store.data.tags.push({ tag: "Intervening", type: 1 });
  store.data.revision = "external";
  const before = clone(store.data);
  await assert.rejects(app.undo(), /Undo refused/);
  assert.deepEqual(store.data, before);
});
test("multiple publications and independent reviews cannot inherit another application's state", async () => {
  const one = fixture(),
    two = fixture({ ...publication, id: 2, key: "APP00002" });
  one.review.acceptAll(publication);
  const plan = await one.app.preview();
  await assert.rejects(two.app.apply(plan));
  await one.app.apply(plan);
  assert.equal(two.store.changes, 0);
  assert.equal(two.review.summary().accepted, 0);
  assert.equal(two.app.canUndo, false);
});
test("tampered canonical IDs, vocabulary versions, and inconsistent inheritance cannot apply", async () => {
  const { review, app, store } = fixture();
  review.acceptAll(publication);
  const original = review.reviewed.bind(review);
  for (const change of [
    (b: ReturnType<typeof original>) => {
      b.vocabularyVersion = "changed";
    },
    (b: ReturnType<typeof original>) => {
      b.decisions.push({ termId: "hallucinated", decision: "accepted" });
    },
    (b: ReturnType<typeof original>) => {
      b.acceptedTermIds.push("geo.france");
    },
  ]) {
    review.reviewed = () => {
      const boundary = original();
      change(boundary);
      return boundary;
    };
    await assert.rejects(app.preview());
    assert.equal(store.changes, 0);
  }
});

test("6B existing review application delegates exact accepted terms to durable operations and persistent undo", async () => {
  const { TagManager } = await import("../src/application/operations.ts");
  const { nativeTagJournal } = await import("../src/zotero/tag-journal.ts");
  const { store, review } = fixture();
  review.decide(publication, ["geo.bavaria"], "accepted");
  const data = new Map<string, unknown>();
  const journal = nativeTagJournal("/temporary", {
    exists: async (p) => data.has(p),
    readJSON: async (p) => structuredClone(data.get(p)),
    writeJSON: async (p, v) => {
      data.set(p, structuredClone(v));
    },
  });
  const manager = new TagManager(
    {
      libraries: () => [{ id: 1, name: "Synthetic", type: "user" }],
      publications: async () => [publication],
      snapshot: async () => ({
        publication,
        tags: clone(store.data.tags),
        stamp: store.data.revision + tagKey(store.data.tags),
        source: store.data.content,
        category: "publication",
      }),
      transaction: (action) => store.transaction(action),
      setTags: async (p, tags) =>
        store.change(
          p,
          tags
            .filter((t) => !store.data.tags.some((v) => v.tag === t.tag))
            .map((t) => t.tag),
          store.data.tags
            .filter((t) => !tags.some((v) => v.tag === t.tag))
            .map((t) => t.tag),
        ),
    },
    journal,
  );
  const app = new TagApplication(engine, store, store.data, review, {
    apply: async (_before, accepted, validate) => {
      const op = await manager.prepare(
        "add",
        [{ publication, classificationID: "saved-single", accepted }],
        {},
        validate,
      );
      await manager.execute(op.id, validate);
      return op.id;
    },
    undo: async (id) => {
      const op = await manager.undo(id);
      await manager.execute(op.id);
    },
  });
  const plan = await app.preview(),
    receipt = await app.apply(plan);
  assert.ok(receipt.added.includes("Bavaria"));
  assert.ok(app.canUndo);
  assert.equal((await journal.list()).length, 1);
  assert.deepEqual(
    (await journal.ownership(publication))!.tags.map((t) => t.tag),
    [...plan.additions],
  );
  await app.undo();
  assert.ok(!store.data.tags.some((t) => t.tag === "Bavaria"));
  assert.ok(store.data.tags.some((t) => t.tag === "Germany" && t.type === 1));
});
