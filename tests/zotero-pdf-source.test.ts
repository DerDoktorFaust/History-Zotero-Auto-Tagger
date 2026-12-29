import assert from "node:assert/strict";
import { test } from "node:test";
import { PdfExtractionService } from "../src/pdf/extraction.ts";
import {
  ZoteroPdfSource,
  publicationIdentity,
  type NativeItem,
  type PdfHost,
} from "../src/zotero/pdf-source.ts";

function fixture() {
  const calls: unknown[][] = [];
  const parent: NativeItem = {
    id: 7,
    libraryID: 1,
    key: "PUB00007",
    isRegularItem: () => true,
    getDisplayTitle: () => "Research",
    getAttachments: () => [8, 9, 10],
  };
  const attachment: NativeItem = {
    id: 8,
    libraryID: 1,
    key: "PDF00008",
    parentID: 7,
    isRegularItem: () => false,
    getDisplayTitle: () => "Primary PDF",
    attachmentPath: "storage:main.pdf",
    isPDFAttachment: () => true,
    getFilePathAsync: async () => "/test/main.pdf",
  };
  const epub: NativeItem = {
    ...attachment,
    id: 9,
    key: "EPUB0009",
    isPDFAttachment: () => false,
  };
  const missing: NativeItem = {
    ...attachment,
    id: 10,
    key: "PDF00010",
    getFilePathAsync: async () => false,
  };
  const items = new Map([
    [7, parent],
    [8, attachment],
    [9, epub],
    [10, missing],
  ]);
  const host: PdfHost = {
    Items: { getAsync: async (id) => items.get(id) },
    PDFWorker: {
      getFullText: async (...args) => {
        calls.push(args);
        return { text: "Text", extractedPages: 1, totalPages: 1 };
      },
    },
  };
  const source = new ZoteroPdfSource(host, {
    stat: async () => ({ type: "regular", size: 12 }),
  });
  return {
    source,
    service: new PdfExtractionService(source),
    host,
    items,
    attachment,
    pub: publicationIdentity(parent),
    calls,
  };
}

test("discovers only actual child PDFs, distinguishes missing, and calls getFullText with attachment ID and normal priority", async () => {
  const f = fixture();
  const candidates = await f.source.discover(f.pub);
  assert.deepEqual(
    candidates.map((c) => c.availability),
    ["available", "missing"],
  );
  const result = await f.service.extract(f.pub, { maxPages: 30 });
  assert.equal(result.status, "success");
  assert.deepEqual(f.calls, [[8, 30, false]]);
  await f.service.extract(f.pub, { maxPages: null });
  assert.deepEqual(f.calls[1], [8, null, false]);
});

test("legacy descriptors are never resolved and replaced/moved attachments are blocked", async () => {
  const f = fixture();
  f.items.set(8, {
    ...f.attachment,
    attachmentPath: "AAAAlegacy",
    getFilePathAsync: async () => {
      throw new Error("must not be called");
    },
  });
  const candidates = await f.source.discover(f.pub);
  assert.equal(candidates[0]?.availability, "unsafe");
  assert.equal(
    (await f.service.extract(f.pub, { maxPages: 30 })).error?.code,
    "unavailable_pdf",
  );
  assert.deepEqual(f.calls, []);
  f.items.set(8, f.attachment);
  const selected = (await f.source.discover(f.pub))[0]!;
  f.items.set(8, { ...f.attachment, parentID: 99 });
  await assert.rejects(
    f.source.extract(f.pub, selected, 30),
    /no longer attached/,
  );
  assert.deepEqual(f.calls, []);
});

test("missing or changed native APIs produce graceful failures", async () => {
  const f = fixture();
  delete f.host.PDFWorker;
  assert.equal(
    (await f.service.extract(f.pub, { maxPages: 30 })).error?.code,
    "api_unavailable",
  );
  delete f.host.Items;
  assert.equal(
    (await f.service.extract(f.pub, { maxPages: 30 })).error?.code,
    "api_unavailable",
  );
});

test("a PDF disappearing after discovery never reaches the worker", async () => {
  const f = fixture();
  const selected = (await f.source.discover(f.pub))[0]!;
  f.items.set(8, { ...f.attachment, getFilePathAsync: async () => false });
  await assert.rejects(
    f.source.extract(f.pub, selected, 30),
    /not locally available/,
  );
  assert.deepEqual(f.calls, []);
});
