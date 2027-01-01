import assert from "node:assert/strict";
import { test } from "node:test";
import { Phase4Commands, type Phase4Host } from "../src/zotero/phase4.ts";
import type { DocumentExtraction } from "../src/document/extraction.ts";
import { nativeBatchStorage } from "../src/zotero/batch-storage.ts";
import { nativeTagJournal } from "../src/zotero/tag-journal.ts";
import { TagManager } from "../src/application/operations.ts";
import { newProfile, writeProfiles } from "../src/llm/profiles.ts";
import { publicationMetadata } from "../src/zotero/metadata.ts";
import { metadataFingerprint } from "../src/history/records.ts";
import { memoryCache } from "../src/semantic/cache.ts";
import { SEMANTIC_KEY, semanticDefaults } from "../src/semantic/settings.ts";
import { engine } from "./fixtures/batch.ts";
import {
  candidateReply,
  type AdjudicationPayload,
} from "./fixtures/adjudication.ts";
import { nativeInferenceFixture } from "./native-inference-fixture.mjs";
import { ReviewTestNode } from "./review-dom.ts";

const button = (root: ReviewTestNode, label: string) =>
  root.all().find((n) => n.tagName === "button" && n.textContent === label);
async function until(check: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail("Timed out waiting for workflow");
}

for (const [count, embeddingUnavailable] of [
  [1, false],
  [2, false],
  [5, false],
  [5, true],
] as const)
  test(`8B.4 ${count} selected publications use the durable queue${embeddingUnavailable ? " during an embedding outage" : " and Classification Manager"}`, async (t) => {
    const data = new Map<string, unknown>();
    const prefs = {
      get: (key: string) => data.get(key),
      set: (key: string, value: unknown) => {
        data.set(key, value);
      },
    };
    const profile = {
      ...newProfile("lm-studio"),
      modelIdentifier: "mock",
      contextTokens: 32768,
      generationTokens: 4000,
      maxRequests: 64,
    };
    writeProfiles(prefs, {
      version: 1,
      activeId: profile.id,
      profiles: [profile],
    });
    if (embeddingUnavailable)
      prefs.set(
        SEMANTIC_KEY,
        JSON.stringify({ ...semanticDefaults, enabled: true }),
      );
    const files = new Map<string, unknown>();
    const io = {
      exists: async (p: string) => files.has(p),
      readJSON: async (p: string) => structuredClone(files.get(p)),
      writeJSON: async (p: string, value: unknown) => {
        files.set(p, structuredClone(value));
      },
    };
    const storage = nativeBatchStorage("/synthetic", io);
    const tags = new Map(
      Array.from({ length: count }, (_, i) => [
        i + 1,
        [{ tag: "manual note", type: 0 }],
      ]),
    );
    const title = embeddingUnavailable
      ? "Forced Labor in Bavaria during the Nazi Period, 1939–1945"
      : "History of Bavaria";
    const items = Array.from({ length: count }, (_, i) => ({
      id: i + 1,
      libraryID: 1,
      key: `PUB${i + 1}`,
      itemTypeID: 1,
      isRegularItem: () => true,
      getDisplayTitle: () => title,
      getField: (key: string) => (key === "title" ? title : ""),
      getCreatorsJSON: () => [],
      getTags: () => tags.get(i + 1)!,
    }));
    const host: Phase4Host = {
      Prefs: prefs,
      ItemTypes: { getName: () => "book" },
      Items: {
        get: (id) => items.find((item) => item.id === id),
        getByLibraryAndKey: (_library, key) =>
          items.find((item) => item.key === key),
      },
      HistoryAutoTaggerBatches: { ...storage, export: async () => {} },
      ...(embeddingUnavailable
        ? {
            HistoryAutoTaggerSemantic: {
              cache: memoryCache(),
              vocabulary: async () => engine,
            },
          }
        : {}),
    };
    host.HistoryAutoTaggerTags = new TagManager(
      {
        libraries: () => [{ id: 1, name: "Synthetic", type: "user" }],
        publications: async () =>
          items.map((item) => ({ ...item, title: item.getDisplayTitle() })),
        transaction: async (action) => action(),
        snapshot: async (pub) => ({
          publication: pub,
          tags: structuredClone(tags.get(pub.id)!),
          source: metadataFingerprint(
            await publicationMetadata(items[pub.id - 1]!, host),
          ),
          stamp: JSON.stringify(tags.get(pub.id)),
          category: "publication",
        }),
        setTags: async (pub, value) => {
          tags.set(pub.id, structuredClone(value));
        },
      },
      nativeTagJournal("/synthetic", io),
    );
    const windows: {
      root: ReviewTestNode;
      document: { title: string };
      close(): void;
    }[] = [];
    const parentEvents = new EventTarget();
    const parent = {
      closed: false,
      addEventListener: parentEvents.addEventListener.bind(parentEvents),
      removeEventListener: parentEvents.removeEventListener.bind(parentEvents),
      openDialog: () => {
        const root = new ReviewTestNode("main"),
          events = new EventTarget();
        const child = {
          root,
          closed: false,
          focus: () => {},
          document: {
            title: "",
            getElementById: () => root,
            createElementNS: (_ns: string, tag: string) =>
              new ReviewTestNode(tag),
            createTextNode: (text: string) => {
              const node = new ReviewTestNode("text");
              node.textContent = text;
              return node;
            },
          },
          addEventListener: events.addEventListener.bind(events),
          close() {
            this.closed = true;
            events.dispatchEvent(new Event("unload"));
          },
        };
        windows.push(child);
        return child;
      },
    } as unknown as Window;
    let failedEmbeddings = 0;
    const native = nativeInferenceFixture(
      (request: { url: string; body: { messages: { content: string }[] } }) => {
        if (request.url.endsWith("/embeddings")) {
          failedEmbeddings++;
          return { status: 503, body: { error: "Fixture embedding outage" } };
        }
        const payload = JSON.parse(
          request.body.messages[1]!.content,
        ) as AdjudicationPayload;
        const reply = payload.expectedIds
          ? candidateReply(
              engine,
              payload,
              embeddingUnavailable ? ["subject.forced-labor"] : ["geo.bavaria"],
              "M-title-1",
            )
          : payload.temporalEvidenceRefs
            ? { scopes: [] }
            : { concepts: [], queries: [] };
        return {
          status: 200,
          body: {
            choices: [
              {
                finish_reason: "stop",
                message: { content: JSON.stringify(reply) },
              },
            ],
          },
        };
      },
    );
    const globals = globalThis as unknown as Record<string, unknown>;
    const previous = {
      Components: globals.Components,
      Services: globals.Services,
    };
    Object.assign(globals, {
      Components: native.components,
      Services: native.services,
    });
    const commands = new Phase4Commands(
      host,
      {
        alert: (_parent, _title, message) => assert.fail(message),
        confirm: () => true,
      },
      {
        inspectSources: async () => [],
        extract: async (_pub, options) => {
          assert.equal(options.unattended, true);
          return {
            source: "metadata-only",
            sections: [],
            warnings: [],
            extractionMs: 0,
            incomplete: false,
          };
        },
      } as unknown as DocumentExtraction,
    );
    commands.configureReview("chrome://synthetic/", "test");
    t.after(() => {
      commands.shutdown();
      windows.forEach((w) => w.close());
      Object.assign(globals, previous);
    });
    const running = commands.classify(parent, items, engine);
    await until(
      () =>
        !!windows[0] &&
        !!button(windows[0].root, "Run selected mode") &&
        !button(windows[0].root, "Run selected mode")!.disabled,
    );
    assert.equal(native.opened.length, 0, "preflight never infers");
    button(windows[0]!.root, "Run selected mode")!.fire("click");
    await running;
    assert.equal(
      windows.length,
      2,
      "only shared preflight and manager open; individual review is explicit",
    );
    assert.equal(
      windows[1]!.document.title,
      "Classification Manager — History Zotero Auto-Tagger",
    );
    const root = windows[1]!.root;
    assert.equal(root.className, "classification-manager");
    assert.ok(native.opened.length > 0);
    const summaries = await storage.summaries!();
    assert.equal(summaries.length, 1);
    const batch = (await storage.load!(summaries[0]!.id))!;
    assert.match(batch.id, /^batch-/);
    assert.equal(batch.entries.length, count);
    assert.equal(batch.queue!.state, "completed");
    assert.ok(batch.entries.every((entry) => entry.proposal && entry.metadata));
    assert.ok(tags.get(1)!.every((tag) => tag.tag === "manual note"));
    if (embeddingUnavailable) {
      assert.ok(failedEmbeddings >= count);
      for (const entry of batch.entries) {
        assert.equal(entry.infrastructureFailure, false);
        assert.equal(entry.status, "Completed with notices");
        assert.equal(entry.proposal?.semantic?.status, "fallback");
        for (const id of [
          "geo.bavaria",
          "geo.germany",
          "geo.europe",
          "chrono.1940s",
          "chrono.20th-century",
          "period.nazi-period",
          "subject.forced-labor",
          "subject.labor-history",
        ])
          assert.ok(entry.proposal?.result.assignedTermIds.includes(id), id);
      }
    }
    await until(
      () => button(root, "Accept All & Apply Tags")?.disabled === false,
    );
    const apply = button(root, "Accept All & Apply Tags")!;
    assert.match(apply.className, /cm-bulk-ready/);
    if (count === 1) {
      const requests = native.opened.length;
      apply.fire("click");
      await until(
        () => root.textContent.includes("Tags Applied") && !commands.busy,
      );
      assert.ok(tags.get(1)!.some((tag) => tag.tag === "Bavaria"));
      assert.ok(tags.get(1)!.some((tag) => tag.tag === "manual note"));
      assert.ok(
        (await storage.load!(batch.id))!.entries[0]!.review!.acceptedTermIds
          .length,
      );
      assert.equal(
        native.opened.length,
        requests,
        "tag application never infers",
      );
    }
    await commands.classificationManager(parent);
    assert.equal(windows.length, 2, "reopening focuses the same manager");
  });
