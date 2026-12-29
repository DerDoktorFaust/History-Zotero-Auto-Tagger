import assert from "node:assert/strict";
import { test } from "node:test";
import { DocumentExtraction } from "../src/document/extraction.ts";
import { Phase4Commands, type Phase4Host } from "../src/zotero/phase4.ts";
import { Cancellation } from "../src/llm/client.ts";
import type { DocumentOptions } from "../src/document/types.ts";
import {
  LARGE_DOCUMENT_POLICY,
  readLargeDocumentPolicy,
} from "../src/document/policy.ts";
import { queueSnapshot, resumeConflict } from "../src/persistent-queue.ts";
import { readinessBatch } from "./fixtures/readiness.ts";
import { nativeBatchStorage } from "../src/zotero/batch-storage.ts";
import { BatchQueue } from "../src/batch.ts";
const pub = { id: 1, libraryID: 1, key: "PUB1", title: "Synthetic biography" };
const candidate = (id: number, large = true) => ({
  id,
  libraryID: 1,
  key: `PDF${id}`,
  title: `Attachment ${id}`,
  format: "pdf" as const,
  availability: "available" as const,
  sizeBytes: large ? 100 * 1024 * 1024 : 100,
});
function fixture(mode: "text" | "empty" | "failure", multiple = false) {
  const seen: number[] = [];
  const extraction = new DocumentExtraction(
    {
      discover: async () => [],
      discoverAttachments: async () =>
        multiple ? [candidate(2), candidate(3, false)] : [candidate(2)],
      extract: async (_p, a) => {
        seen.push(a.id);
        if (a.id === 2 && mode === "failure")
          throw new Error("worker unavailable");
        return {
          text:
            a.id === 2 && mode === "empty"
              ? ""
              : "Embedded substantive historical text",
          extractedPages: 1,
          totalPages: 1,
        };
      },
    },
    {
      discover: async () => [],
      resolveLocal: async () => {
        throw new Error("No EPUB");
      },
    },
    async () => {
      throw new Error("No EPUB");
    },
  );
  let saved: unknown = "ask",
    prompts = 0;
  const prefs = {
    get: () => saved,
    set: (_k: string, v: unknown) => {
      saved = v;
    },
  };
  const command = new Phase4Commands(
    { Prefs: prefs } as unknown as Phase4Host,
    {
      alert: () => {
        throw new Error("Blocking alert");
      },
      confirm: () => {
        prompts++;
        return true;
      },
      select: () => {
        throw new Error("Blocking chooser");
      },
    },
    extraction,
  );
  const options = (unattended: boolean, policy?: "automatic" | "ask") =>
    (
      command as unknown as {
        options(
          p: null,
          c: Cancellation,
          u: boolean,
          policy?: "automatic" | "ask",
        ): DocumentOptions;
      }
    ).options(null, new Cancellation(), unattended, policy);
  return { extraction, options, seen, prefs, prompts: () => prompts };
}
for (const mode of ["text", "empty", "failure"] as const)
  test(`8A.1 unattended large PDF ${mode} never prompts and retains bounded fallback`, async () => {
    const f = fixture(mode);
    const result = await f.extraction.extract(pub, f.options(true, "ask"));
    assert.equal(f.prompts(), 0);
    assert.deepEqual(f.seen, [2]);
    assert.equal(result.source, mode === "text" ? "pdf" : "metadata-only");
    assert.ok(result.warnings.some((w) => w.includes("Unattended")));
    if (mode !== "text") {
      assert.ok(result.incomplete);
      assert.ok(result.warnings.some((w) => w.includes("Metadata-only")));
    }
  });
test("8A.1 mixed sizes preserve sibling evidence after large-file failure", async () => {
  const f = fixture("failure", true),
    r = await f.extraction.extract(pub, f.options(true));
  assert.deepEqual(f.seen, [2, 3]);
  assert.equal(f.prompts(), 0);
  assert.equal(r.attachments![0]!.status, "failed");
  assert.equal(r.attachments![1]!.status, "processed");
  assert.ok(r.incomplete);
});
test("8A.1 interactive ask is preserved and automatic is the persistent default", async () => {
  const f = fixture("text");
  await f.extraction.extract(pub, f.options(false));
  assert.equal(f.prompts(), 1);
  f.prefs.set(LARGE_DOCUMENT_POLICY, "automatic");
  await f.extraction.extract(pub, f.options(false));
  assert.equal(f.prompts(), 1);
  assert.equal(readLargeDocumentPolicy({ get: () => undefined }), "automatic");
  assert.equal(readLargeDocumentPolicy(f.prefs), "automatic");
});
test("8A.1 unattended option bypasses even a hostile modal callback", async () => {
  const f = fixture("text");
  await f.extraction.extract(pub, {
    ...f.options(true),
    confirmLarge: () => {
      throw new Error("Must never call prompt");
    },
  });
  assert.deepEqual(f.seen, [2]);
});
test("8A.1 policy survives storage restart, settings changes and recovery; queue continues after fallback", async () => {
  const data = new Map<string, unknown>();
  const files = {
    exists: async (p: string) => data.has(p),
    readJSON: async (p: string) => structuredClone(data.get(p)),
    writeJSON: async (p: string, v: unknown) => {
      data.set(p, structuredClone(v));
    },
  };
  const b = readinessBatch("unattended", 3);
  b.queue!.snapshot.largeDocumentPolicy = "ask";
  const storage = nativeBatchStorage("/synthetic", files);
  await storage.save(b);
  b.queue!.state = "running";
  await storage.save(b);
  const recovered = nativeBatchStorage("/synthetic", files);
  await recovered.recover!();
  const r = (await recovered.load!(b.id))!;
  assert.equal(r.queue!.snapshot.largeDocumentPolicy, "ask");
  const current = queueSnapshot({
    ...r.queue!.snapshot,
    largeDocumentPolicy: "automatic",
  });
  assert.equal(resumeConflict(r.queue!.snapshot, current), undefined);
  const seen: number[] = [];
  await new BatchQueue(
    r,
    (e) => recovered.save(r, e),
    () => {},
  ).execute(async (e) => {
    seen.push(e.id);
    const f = fixture(e.id === 1 ? "failure" : "text");
    await f.extraction.extract(
      e,
      f.options(true, r.queue!.snapshot.largeDocumentPolicy),
    );
    assert.equal(f.prompts(), 0);
  });
  assert.deepEqual(seen, [1, 2, 3]);
  assert.equal(r.queue!.state, "completed");
  assert.equal(
    queueSnapshot({ ...r.queue!.snapshot, largeDocumentPolicy: undefined })
      .largeDocumentPolicy,
    "automatic",
  );
});
