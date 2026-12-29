import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { ReviewView, openReviewWindow } from "../src/zotero/review-window.ts";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import { RequestBudget } from "../src/llm/client.ts";
import type { Proposal } from "../src/classification/pipeline.ts";
import type { PublicationMetadata } from "../src/classification/evidence.ts";

import {
  TagApplication,
  type TagStore,
  type ItemSnapshot,
} from "../src/application/service.ts";
import { formatProposal } from "../src/classification/diagnostics.ts";
import { ReviewTestNode as Node } from "./review-dom.ts";

const engine = new VocabularyEngine(
  readFileSync(
    new URL("../vocabulary/scholarly-vocabulary.json", import.meta.url),
    "utf8",
  ),
);
const publication = {
  id: 1,
  libraryID: 1,
  key: "SYNTH001",
  title: "<script>History of Bavaria</script>",
};
const metadata: PublicationMetadata = {
  publication,
  title: publication.title,
  abstract: "",
  creators: ["author: Synthetic Author"],
  publicationDate: "2026",
  itemType: "book",
  publicationPlace: "",
  publisher: "",
  container: "",
  language: "",
};
function proposal(): Proposal {
  const settings = {
    apiBaseURL: "http://127.0.0.1:1234/v1",
    modelIdentifier: "synthetic-model",
    connectionName: "Synthetic provider",
    contextTokens: 8192,
    generationTokens: 1200,
    timeoutSeconds: 30,
    maxRequests: 5,
    maxSeconds: 120,
    thorough: false,
  };
  return {
    result: engine.evaluate({
      publication,
      decisions: [
        {
          termId: "geo.bavaria",
          status: "direct",
          rationale: "Historical focus",
          evidence: ["P1-1 — PDF page 1, excerpt 1: “Historical Bavaria”"],
        },
      ],
      proposedMissingConcepts: [
        {
          label: "Synthetic missing concept",
          rationale: "Separate future review",
          evidence: [],
        },
      ],
    }),
    settings,
    source: "pdf",
    fullExtraction: true,
    coverage: {
      usedPassages: 1,
      availablePassages: 1,
      usedCharacters: 10,
      availableCharacters: 10,
      usedSections: 1,
      availableSections: 1,
      candidateIds: 1,
      offeredIds: 1,
    },
    warnings: [],
    invalidIds: [],
    model: "synthetic-model",
    timing: { extractionMs: 10, evidenceMs: 2, retrievalMs: 3, totalMs: 40 },
    inference: new RequestBudget(settings).metrics,
    analysis: { concepts: [], queries: [] },
    priorAssessments: [],
    audit: [],
    followUpRequests: 0,
  };
}
function fixture(copyTags?: (text: string) => void) {
  const root = new Node("main");
  let cancelled = 0;
  let closed = false;
  const keyEvents = new EventTarget();
  const document = {
    createElementNS: (_namespace: string, tag: string) => new Node(tag),
    defaultView: {
      addEventListener: keyEvents.addEventListener.bind(keyEvents),
      close: () => {
        closed = true;
      },
    },
  } as unknown as Document;
  const view = new ReviewView(
    document,
    root as unknown as HTMLElement,
    () => {
      cancelled++;
    },
    copyTags,
  );
  const button = (label: string) =>
    root
      .all()
      .find(
        (n) =>
          n.tagName === "button" &&
          (n.attributes["aria-label"] ?? n.textContent) === label,
      )!;
  return {
    root,
    view,
    button,
    cancelled: () => cancelled,
    closed: () => closed,
    keyEvents,
  };
}

test("native view presents loading, cancellation and failure without creating review decisions", () => {
  const f = fixture();
  f.view.progress("Extracting…");
  assert.equal(f.root.attributes["aria-busy"], "true");
  f.button("Cancel classification").fire("click");
  assert.equal(f.cancelled(), 1);
  f.view.fail("Service unavailable");
  assert.equal(f.root.attributes["aria-busy"], "false");
  assert.match(
    f.root.textContent,
    /Classification unavailable.*Service unavailable/,
  );
  assert.equal(f.view.reviewed(), undefined);
  f.view.close();
  assert.equal(f.closed(), true);
});

test("native review actions update a single rendered view, retain evidence and separate suggestions", () => {
  const f = fixture();
  f.view.show(proposal(), metadata, ["Germany", "Existing only"], engine);
  const text = f.root.textContent;
  assert.match(text, /Synthetic Author.*2026.*book/);
  assert.match(text, /Geography/);
  assert.match(text, /Historical focus/);
  assert.match(text, /Publication text evidence.*PDF page 1/);
  assert.match(text, /Included by: Bavaria/);
  assert.match(text, /Existing tags \(2\).*preserved/);
  assert.match(text, /Suggested vocabulary additions \(1\)/);
  assert.match(text, /Server-reported usage.*unavailable/);
  assert.equal(
    f.root.all().some((n) => n.tagName === "script"),
    false,
  );
  const accept = f.button("Accept Bavaria");
  accept.fire("click");
  assert.ok(f.view.reviewed()!.acceptedTermIds.includes("geo.germany"));
  assert.ok(!f.view.reviewed()!.additions.some((a) => a.label === "Germany"));
  assert.equal(f.button("Accept Bavaria"), accept);
  f.button("Reject Germany").fire("click");
  assert.match(f.root.textContent, /Decision unchanged/);
  f.button("Reject Bavaria").fire("click");
  assert.ok(!f.view.reviewed()!.acceptedTermIds.includes("geo.germany"));
  f.button("Reset decisions").fire("click");
  f.button("Accept all valid").fire("click");
  assert.ok(
    f.view
      .reviewed()!
      .additions.every((a) => a.label !== "Synthetic missing concept"),
  );
  f.button("Reject category").fire("click");
  assert.equal(f.view.reviewed()!.acceptedTermIds.length, 0);
  f.button("Reset decisions").fire("click");
  const search = f.root.all().find((n) => n.type === "search")!;
  search.value = "Bavaria";
  search.fire("input");
  assert.equal(
    f.root.all().find((n) => n.dataset.termId === "geo.germany")!.hidden,
    true,
  );
  assert.equal(
    f.root.all().find((n) => n.dataset.termId === "geo.bavaria")!.hidden,
    false,
  );
  search.value = "";
  search.fire("input");
  const pending = f.root.all().find((n) => n.type === "checkbox")!;
  pending.checked = true;
  pending.fire("change");
  accept.fire("click");
  assert.equal(
    f.root.all().find((n) => n.dataset.termId === "geo.bavaria")!.hidden,
    true,
  );
  assert.throws(
    () => f.view.show(proposal(), metadata, [], engine),
    /cannot be reassigned/,
  );
});

test("empty and incomplete evidence display honest fallbacks; identity mismatches are rejected", () => {
  const p = proposal();
  p.result = engine.evaluate({ publication, decisions: [] });
  p.warnings = ["No validated decisions; service failed."];
  const f = fixture();
  f.view.show(p, metadata, [], engine);
  assert.match(f.root.textContent, /No validated or uncertain tag proposals/);
  assert.match(f.root.textContent, /requires review/);
  assert.match(f.root.textContent, /service failed/);
  const incomplete = proposal();
  incomplete.result.terms.find(
    (r) => r.termId === "geo.bavaria",
  )!.assessments[0]!.evidence = [];
  const second = fixture();
  second.view.show(incomplete, metadata, [], engine);
  assert.match(second.root.textContent, /No supporting excerpts are available/);
  assert.match(second.root.textContent, /Needs review/);
  assert.throws(
    () =>
      fixture().view.show(
        proposal(),
        { ...metadata, publication: { ...publication, key: "OTHER" } },
        [],
        engine,
      ),
    /does not match/,
  );
});

test("window lifecycle binds packaged assets, cancels pending loads, and closes with owning window", async () => {
  const root = new Node("main");
  const parentEvents = new Node("window");
  const events = new Node("window");
  let loaded = true;
  let closed = 0;
  let onClose = 0;
  const child = {
    closed: false,
    document: {
      getElementById: () => (loaded ? root : null),
      createElementNS: (_ns: string, tag: string) => new Node(tag),
    },
    close() {
      closed++;
      this.closed = true;
      events.fire("unload");
    },
    addEventListener: events.addEventListener.bind(events),
  };
  child.document = {
    ...child.document,
    defaultView: child,
  } as typeof child.document;
  const parent = {
    openDialog(url: string, _name: string, features: string) {
      assert.equal(url, "jar:file:///test.xpi!/content/review.xhtml");
      assert.match(features, /resizable/);
      return child;
    },
    addEventListener: parentEvents.addEventListener.bind(parentEvents),
    removeEventListener: parentEvents.removeEventListener.bind(parentEvents),
  } as unknown as Window;
  await openReviewWindow(
    parent,
    "jar:file:///test.xpi!/",
    () => {},
    () => {
      onClose++;
    },
  );
  parentEvents.fire("unload");
  assert.equal(closed, 1);
  assert.equal(onClose, 1);
  loaded = false;
  child.closed = false;
  const pending = openReviewWindow(
    parent,
    "jar:file:///test.xpi!/",
    () => {},
    () => {},
  );
  child.close();
  await assert.rejects(pending, /closed before loading/);
});

test("initial about:blank unload cannot cancel the final chrome document", async () => {
  const root = new Node("main");
  const events = new Node("window");
  const parentEvents = new Node("window");
  let loaded = false;
  let closed = false;
  let notifications = 0;
  const child = {
    closed: false,
    document: {
      getElementById: () => (loaded ? root : null),
      createElementNS: (_ns: string, tag: string) => new Node(tag),
    },
    addEventListener: events.addEventListener.bind(events),
    close() {
      this.closed = true;
      closed = true;
      events.fire("unload");
    },
  };
  const parent = {
    openDialog: () => child,
    addEventListener: parentEvents.addEventListener.bind(parentEvents),
    removeEventListener: parentEvents.removeEventListener.bind(parentEvents),
  } as unknown as Window;
  const pending = openReviewWindow(
    parent,
    "chrome://history-auto-tagger/",
    () => {},
    () => {
      notifications++;
    },
  );
  events.fire("unload"); // Navigation from initial about:blank, not a close.
  loaded = true;
  const view = await pending;
  assert.ok(view);
  assert.equal(closed, false);
  assert.equal(notifications, 0);
  child.close();
  assert.equal(notifications, 1);
});

test("review close button and platform close accelerator close their own window", () => {
  const button = fixture();
  button.view.progress("Loading");
  button.button("Close review").fire("click");
  assert.equal(button.closed(), true);
  const keyboard = fixture();
  keyboard.view.show(proposal(), metadata, [], engine);
  const event = new Event("keydown", { cancelable: true });
  Object.defineProperties(event, {
    key: { value: "w" },
    metaKey: { value: true },
  });
  keyboard.keyEvents.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(keyboard.closed(), true);
});

test("summary precedes evidence and copy matches the complete displayed alphabetical list", async () => {
  let copied = "";
  const f = fixture((text) => {
    copied = text;
  });
  const p = proposal();
  f.view.show(p, metadata, [], engine);
  const list = f.root
    .all()
    .find((n) => n.attributes["data-summary"] === "valid-tags")!;
  const evidence = f.root.all().find((n) => n.className === "evidence")!;
  assert.ok(f.root.all().indexOf(list) < f.root.all().indexOf(evidence));
  f.button("Copy Tags").fire("click");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(copied.split("\n").join(" · "), list.textContent);
  assert.match(f.root.textContent, /1 direct/);
  assert.ok(
    f.root
      .all()
      .filter((n) => n.className === "category")
      .every((n) => !n.open),
  );
  const report = formatProposal(p, engine);
  assert.ok(
    report.indexOf("PROPOSED VALID TAGS") < report.indexOf("Connection:"),
  );
  assert.ok(
    report.indexOf("UNCERTAIN / REQUIRES REVIEW") <
      report.indexOf("Connection:"),
  );
});

test("review UI previews before writing, reports verified additions, and supports undo", async () => {
  const f = fixture();
  let revision = 0;
  const before: ItemSnapshot = {
    publication,
    content: "original",
    revision: "0",
    tags: [{ tag: "Germany", type: 1 }],
  };
  const saved = JSON.parse(JSON.stringify(before)) as ItemSnapshot;
  let writes = 0;
  const store: TagStore = {
    snapshot: async () => JSON.parse(JSON.stringify(saved)),
    transaction: async (action) => action(),
    change: async (_pub, add, remove) => {
      writes++;
      saved.tags = [
        ...saved.tags.filter((t) => !remove.includes(t.tag)),
        ...add.map((tag) => ({ tag, type: 0 })),
      ];
      saved.revision = String(++revision);
    },
  };
  f.view.show(
    proposal(),
    metadata,
    ["Germany"],
    engine,
    (review) => new TagApplication(engine, store, before, review),
  );
  const wait = async (predicate: () => boolean) => {
    for (let n = 0; n < 40 && !predicate(); n++)
      await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(predicate());
  };
  assert.equal(f.button("Apply Accepted Tags").disabled, true);
  f.button("Accept Bavaria").fire("click");
  f.button("Apply Accepted Tags").fire("click");
  await wait(() => f.root.textContent.includes("Exact additions"));
  assert.equal(writes, 0);
  assert.equal(f.button("Confirm additions").hidden, false);
  f.button("Confirm additions").fire("click");
  await wait(() => f.root.textContent.includes("Tags actually added:"));
  assert.equal(writes, 1);
  assert.ok(saved.tags.some((t) => t.tag === "Bavaria"));
  assert.match(f.root.textContent, /Successfully applied/);
  f.button("Undo tag application").fire("click");
  await wait(() => f.root.textContent.includes("Tags undone:"));
  assert.deepEqual(saved.tags, before.tags);
  assert.equal(f.button("Undo tag application").disabled, true);
});
