import assert from "node:assert/strict";
import { test } from "node:test";
import { canClassify, selectionDiagnostic } from "../src/selection.ts";
import type { BibliographicItem } from "../src/zotero/api.ts";

function item(overrides: Partial<BibliographicItem> = {}): BibliographicItem {
  return {
    id: 1,
    libraryID: 1,
    key: "TEST0001",
    isRegularItem: () => true,
    getDisplayTitle: () => "Historische Forschung",
    ...overrides,
  };
}

test("diagnoses one or multiple bibliographic selections with stable identities", () => {
  const a = item();
  const b = item({
    id: 2,
    libraryID: 4,
    key: "TEST0002",
    getDisplayTitle: () => "История",
  });
  assert.match(selectionDiagnostic([a]), /1 selected publication\b/);
  const text = selectionDiagnostic([a, b]);
  assert.match(text, /2 selected publications/);
  assert.match(text, /Historische Forschung\n.*Library 1 · Item TEST0001/);
  assert.match(text, /История\n.*Library 4 · Item TEST0002/);
});

test("rejects empty, mixed, attachment/note/annotation, deleted and feed selections", () => {
  assert.equal(canClassify([]), false);
  for (const bad of [
    item({ isRegularItem: () => false }),
    item({ deleted: true }),
    item({ isFeedItem: true }),
  ]) {
    assert.equal(canClassify([bad]), false);
    assert.equal(canClassify([item(), bad]), false);
    assert.match(selectionDiagnostic([bad]), /ineligible/);
  }
});

test("identifies untitled items without changing a frozen item", () => {
  const untitled = Object.freeze(item({ getDisplayTitle: () => "  " }));
  assert.match(selectionDiagnostic([untitled]), /Untitled publication/);
  assert.match(selectionDiagnostic([untitled]), /TEST0001/);
});
