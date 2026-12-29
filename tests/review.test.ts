import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ClassificationReview } from "../src/review/state.ts";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import type { Assessment } from "../src/vocabulary/classification.ts";
import { existingItemTags } from "../src/zotero/review-source.ts";

const engine = new VocabularyEngine(
  readFileSync(
    new URL("../vocabulary/scholarly-vocabulary.json", import.meta.url),
    "utf8",
  ),
);
const publication = {
  id: 7,
  libraryID: 1,
  key: "REVIEW07",
  title: "Synthetic Bavaria study",
};
const decision = (
  termId: string,
  status: Assessment["status"] = "direct",
): Assessment => ({
  termId,
  status,
  rationale: "Central historical focus.",
  evidence: ["M-title-1 — Bibliographic title: “Synthetic Bavaria study”"],
});
const result = (...decisions: Assessment[]) =>
  engine.evaluate({ publication, decisions });
const create = (...decisions: Assessment[]) =>
  new ClassificationReview(engine, result(...decisions), []);
const state = (review: ClassificationReview, id: string) =>
  review.rows().find((row) => row.termId === id)!;

test("initializes immutable original, separate pending decisions, actual facets and duplicate-free terms", () => {
  const original = result(decision("geo.bavaria"), decision("geo.bavaria"));
  const review = new ClassificationReview(engine, original, [
    "Original",
    "Original",
  ]);
  assert.ok(review.rows().length > 1);
  assert.equal(
    review.rows().length,
    new Set(review.rows().map((r) => r.termId)).size,
  );
  assert.equal(review.summary().pending, review.summary().total);
  assert.equal(state(review, "geo.bavaria").origin, "direct");
  assert.equal(state(review, "geo.germany").origin, "inherited");
  assert.equal(
    state(review, "geo.bavaria").facet,
    engine.get("geo.bavaria")!.facet,
  );
  assert.deepEqual(review.existingTags, ["Original"]);
  original.terms.length = 0;
  assert.ok(review.original.terms.length > 0);
  assert.ok(Object.isFrozen(review.original.scholarlyAssessment.decisions));
});

test("individual accept, reject and reset resolve required ancestors without changing classification", () => {
  const review = create(decision("geo.bavaria"));
  const before = JSON.stringify(review.original);
  assert.equal(
    review.decide(publication, ["geo.bavaria"], "accepted"),
    undefined,
  );
  assert.equal(state(review, "geo.germany").decision, "accepted");
  assert.equal(state(review, "geo.germany").userDecision, "pending");
  assert.ok(state(review, "geo.germany").requiredBy.includes("geo.bavaria"));
  assert.equal(
    review.decide(publication, ["geo.bavaria"], "rejected"),
    undefined,
  );
  assert.equal(state(review, "geo.bavaria").decision, "rejected");
  assert.equal(state(review, "geo.germany").decision, "pending");
  review.decide(publication, ["geo.bavaria"], "pending");
  assert.equal(review.summary().pending, review.summary().total);
  assert.equal(JSON.stringify(review.original), before);
});

test("shared ancestors survive another child's rejection and independent support is preserved", () => {
  const sibling = engine.vocabulary.terms.find(
    (t) => t.id !== "geo.bavaria" && t.implies.includes("geo.germany"),
  )!;
  assert.ok(sibling);
  const review = create(
    decision("geo.bavaria"),
    decision(sibling.id),
    decision("geo.germany"),
  );
  review.decide(publication, ["geo.bavaria", sibling.id], "accepted");
  review.decide(publication, ["geo.bavaria"], "rejected");
  assert.equal(state(review, "geo.germany").decision, "accepted");
  assert.deepEqual(state(review, "geo.germany").requiredBy, [sibling.id]);
  review.decide(publication, ["geo.germany"], "accepted");
  review.decide(publication, [sibling.id], "rejected");
  assert.equal(state(review, "geo.germany").decision, "accepted");
  assert.equal(state(review, "geo.germany").requiredBy.length, 0);
});

test("ancestor rejection and acceptance against explicit rejections are blocked atomically", () => {
  const review = create(decision("geo.bavaria"));
  review.decide(publication, ["geo.bavaria"], "accepted");
  const before = review.reviewed();
  assert.match(
    review.decide(publication, ["geo.germany"], "rejected")!,
    /Decision unchanged.*Germany/,
  );
  assert.deepEqual(review.reviewed(), before);
  review.reset(publication);
  review.decide(publication, ["geo.germany"], "rejected");
  assert.match(
    review.decide(publication, ["geo.bavaria"], "accepted")!,
    /Decision unchanged/,
  );
  assert.equal(state(review, "geo.bavaria").decision, "pending");
  review.decide(publication, ["geo.germany"], "pending");
  assert.equal(
    review.decide(publication, ["geo.bavaria"], "accepted"),
    undefined,
  );
});

test("category decisions, accept all valid and reset preserve uncertainty", () => {
  const review = create(
    decision("geo.bavaria"),
    decision("subject.racial-citizenship", "uncertain"),
  );
  review.acceptAll(publication);
  assert.equal(state(review, "geo.bavaria").decision, "accepted");
  assert.equal(state(review, "subject.racial-citizenship").decision, "pending");
  assert.equal(state(review, "geo.germany").userDecision, "pending");
  review.reset(publication);
  review.category(publication, "geography", "accepted");
  assert.ok(
    review
      .rows()
      .filter((r) => r.facet === "geography")
      .every((r) => r.decision === "accepted"),
  );
  review.category(publication, "geography", "rejected");
  assert.ok(
    review
      .rows()
      .filter((r) => r.facet === "geography")
      .every((r) => r.decision === "rejected"),
  );
  review.reset(publication);
  assert.equal(review.summary().accepted, 0);
  assert.equal(review.summary().rejected, 0);
});

test("cross-category dependencies make category rejection atomic", () => {
  const term = engine.vocabulary.terms.find((t) =>
    t.implies.some((id) => engine.get(id)!.facet !== t.facet),
  )!;
  assert.ok(term);
  const parent = engine.get(
    term.implies.find((id) => engine.get(id)!.facet !== term.facet)!,
  )!;
  const review = create(decision(term.id));
  review.decide(publication, [term.id], "accepted");
  const before = review.reviewed();
  assert.match(
    review.category(publication, parent.facet, "rejected")!,
    /Decision unchanged/,
  );
  assert.deepEqual(review.reviewed(), before);
});

test("overlapping exact existing labels never enter additions and arbitrary existing tags survive", () => {
  const review = new ClassificationReview(
    engine,
    result(decision("geo.bavaria")),
    ["Bavaria", "Private existing tag", "Germany"],
  );
  review.acceptAll(publication);
  assert.ok(state(review, "geo.bavaria").existing);
  assert.ok(state(review, "geo.germany").existing);
  assert.ok(
    !review
      .reviewed()
      .additions.some((a) => ["Bavaria", "Germany"].includes(a.label)),
  );
  assert.deepEqual(review.reviewed().existingTags, [
    "Bavaria",
    "Private existing tag",
    "Germany",
  ]);
  assert.ok(review.reviewed().acceptedTermIds.includes("geo.bavaria"));
  assert.ok(review.reviewed().inheritedTermIds.includes("geo.germany"));
  assert.equal(
    new Set(review.reviewed().additions.map((a) => a.label)).size,
    review.reviewed().additions.length,
  );
});

test("missing concepts stay in original classification and incomplete evidence needs manual review", () => {
  const incomplete = decision("geo.bavaria");
  incomplete.evidence = [];
  incomplete.rationale = "";
  const original = engine.evaluate({
    publication,
    decisions: [incomplete],
    proposedMissingConcepts: [
      {
        label: "Unlisted historical concept",
        rationale: "Worth future review",
        evidence: [],
      },
    ],
  });
  const review = new ClassificationReview(engine, original, []);
  assert.ok(state(review, "geo.bavaria").needsReview);
  review.acceptAll(publication);
  assert.equal(review.summary().accepted, 0);
  review.decide(publication, ["geo.bavaria"], "accepted");
  assert.ok(review.summary().accepted > 0);
  assert.ok(
    !review
      .reviewed()
      .additions.some((a) => a.label === "Unlisted historical concept"),
  );
  assert.equal(
    review.reviewed().classification.scholarlyAssessment.proposedMissingConcepts
      ?.length,
    1,
  );
});

test("classifier-blocked ancestor is surfaced for explicit review", () => {
  const review = create(
    decision("geo.bavaria"),
    decision("geo.germany", "rejected"),
  );
  assert.ok(state(review, "geo.germany").needsReview);
  assert.ok(state(review, "geo.bavaria").needsReview);
  review.acceptAll(publication);
  assert.equal(review.summary().accepted, 0);
  review.decide(publication, ["geo.bavaria"], "accepted");
  assert.equal(state(review, "geo.germany").decision, "accepted");
});

test("empty, failed, invalid and classifier-rejected results yield no false proposals", () => {
  for (const original of [
    result(),
    result(decision("not-a-term")),
    result(decision("geo.bavaria", "rejected")),
  ]) {
    const review = new ClassificationReview(engine, original, ["Existing"]);
    review.acceptAll(publication);
    review.reset(publication);
    assert.deepEqual(review.summary(), {
      total: 0,
      accepted: 0,
      rejected: 0,
      pending: 0,
    });
    assert.deepEqual(review.reviewed().additions, []);
  }
});

test("identity isolation checks ID, library and stable key; exported decisions cannot mutate review", () => {
  const review = create(decision("geo.bavaria"));
  for (const other of [
    { ...publication, id: 8 },
    { ...publication, libraryID: 2 },
    { ...publication, key: "OTHER" },
  ])
    assert.throws(
      () => review.decide(other, ["geo.bavaria"], "accepted"),
      /different publication/,
    );
  assert.throws(
    () => review.decide(publication, ["unknown"], "accepted"),
    /Unknown/,
  );
  assert.throws(
    () =>
      new ClassificationReview(
        engine,
        { ...result(), vocabularyVersion: "old" },
        [],
      ),
    /version/,
  );
  const second = create(decision("geo.bavaria"));
  review.acceptAll(publication);
  assert.equal(second.summary().accepted, 0);
  const exported = review.reviewed();
  exported.decisions.length = 0;
  exported.additions.length = 0;
  assert.ok(review.reviewed().decisions.length > 0);
  assert.ok(review.reviewed().additions.length > 0);
});

test("tag adapter and every review action leave bibliographic records untouched", async () => {
  const calls: string[] = [];
  const write = () => {
    throw new Error("Bibliographic write attempted");
  };
  const item = {
    ...publication,
    isRegularItem: () => true,
    getDisplayTitle: () => publication.title,
    loadDataType: async (type: string) => {
      calls.push(type);
    },
    getTags: () => [{ tag: "Existing", type: 0 }],
    setTags: write,
    addTag: write,
    removeTag: write,
    setField: write,
    save: write,
    saveTx: write,
  };
  const before = JSON.stringify(item.getTags());
  const review = new ClassificationReview(
    engine,
    result(decision("geo.bavaria")),
    await existingItemTags(item),
  );
  review.acceptAll(publication);
  review.reset(publication);
  review.decide(publication, ["geo.bavaria"], "rejected");
  review.category(publication, "geography", "accepted");
  review.category(publication, "geography", "rejected");
  review.reviewed();
  assert.equal(JSON.stringify(item.getTags()), before);
  assert.deepEqual(calls, ["tags"]);
  await assert.rejects(
    existingItemTags({
      ...publication,
      isRegularItem: () => true,
      getDisplayTitle: () => "",
    }),
    /could not be read/,
  );
});
