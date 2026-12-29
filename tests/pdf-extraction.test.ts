import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LARGE_PDF_BYTES,
  PdfExtractionService,
  processSequentially,
  textMetrics,
  type PdfCandidate,
  type PdfSource,
  type Publication,
} from "../src/pdf/extraction.ts";
import { formatExtraction } from "../src/pdf/diagnostics.ts";

const pub: Publication = {
  id: 1,
  libraryID: 2,
  key: "PUB00001",
  title: "Beispiel",
};
const local: PdfCandidate = {
  id: 2,
  libraryID: 2,
  key: "PDF00001",
  title: "Main PDF",
  availability: "available",
  sizeBytes: 1024,
};
const missing: PdfCandidate = {
  ...local,
  id: 3,
  key: "PDF00002",
  title: "Missing PDF",
  availability: "missing",
  sizeBytes: null,
};
const unicode = "  Über die Straße\n\nHistorische Forschung\f日本語 😀  ";
const response = { text: unicode, extractedPages: 30, totalPages: 300 };

function fixture(candidates = [local], result: unknown = response) {
  const calls: (number | null)[] = [];
  const source: PdfSource = {
    discover: async () => candidates,
    extract: async (_publication, _attachment, limit) => {
      calls.push(limit);
      return result;
    },
  };
  let t = 0;
  return {
    service: new PdfExtractionService(source, () => (t += 10)),
    calls,
    source,
  };
}

test("limited and complete extraction retain Unicode, form feeds and whitespace", async () => {
  const f = fixture();
  const r = await f.service.extract(pub, { maxPages: 30 });
  assert.equal(r.status, "success");
  assert.equal(r.text, unicode);
  assert.equal(r.truncated, true);
  assert.equal(r.characterCount, Array.from(unicode).length);
  assert.equal(r.wordCount, 6);
  assert.equal(r.durationMs, 30);
  assert.equal(r.nativeDurationMs, 10);
  assert.equal(r.publication.key, pub.key);
  assert.equal(r.attachment?.key, local.key);
  assert.deepEqual(f.calls, [30]);
  const complete = fixture([local], { ...response, extractedPages: 300 });
  const full = await complete.service.extract(pub, { maxPages: null });
  assert.equal(full.truncated, false);
  assert.deepEqual(complete.calls, [null]);
  assert.equal(textMetrics("e\u0301cole 1870–71").wordCount, 3);
});

test("distinguishes absent PDFs, missing PDFs and ambiguity; requires explicit local choice", async () => {
  for (const [candidates, code] of [
    [[], "no_pdf"],
    [[missing], "unavailable_pdf"],
  ] as const) {
    const f = fixture([...candidates]);
    assert.equal(
      (await f.service.extract(pub, { maxPages: 30 })).error?.code,
      code,
    );
    assert.deepEqual(f.calls, []);
  }
  const f = fixture([missing, local]);
  const r = await f.service.extract(pub, { maxPages: 30 });
  assert.equal(r.attachment?.key, local.key);
  assert.match(formatExtraction(r), /Missing PDF.*missing/);
  const other = { ...local, id: 4, key: "PDF00004" };
  const multi = fixture([local, other, missing]);
  assert.equal(
    (await multi.service.extract(pub, { maxPages: 30 })).error?.code,
    "ambiguous_pdf",
  );
  assert.equal(
    (
      await multi.service.extract(pub, {
        maxPages: 30,
        choose: (items) => items[1]!,
      })
    ).attachment?.id,
    other.id,
  );
  assert.equal(
    (await multi.service.extract(pub, { maxPages: 30, choose: () => missing }))
      .error?.code,
    "invalid_request",
  );
  assert.equal(
    (await multi.service.extract(pub, { maxPages: 30, choose: () => null }))
      .status,
    "cancelled",
  );
  assert.deepEqual(multi.calls, [30]);
});

test("reports empty, sparse and malformed text, malformed counts and partial page results", async () => {
  const empty = fixture([local], { ...response, text: " \f\n\0" });
  const r = await empty.service.extract(pub, { maxPages: 30 });
  assert.equal(r.error?.code, "empty_text");
  assert.equal(r.extractedPages, 30);
  assert.equal(r.text, " \f\n\0");
  const sparse = fixture([local], {
    ...response,
    text: "A �",
    extractedPages: 2,
  });
  const partial = await sparse.service.extract(pub, { maxPages: 30 });
  assert.equal(partial.status, "success");
  assert.match(partial.warnings.join(" "), /fewer pages.*sparse.*Replacement/);
  assert.equal(partial.truncated, true);
  for (const malformed of [
    undefined,
    {},
    { ...response, text: 2 },
    { ...response, extractedPages: 301 },
    { ...response, extractedPages: 31 },
    { ...response, totalPages: 0 },
    { ...response, extractedPages: 1.2 },
  ]) {
    assert.equal(
      (
        await fixture(
          [local],
          malformed === undefined ? null : malformed,
        ).service.extract(pub, { maxPages: 30 })
      ).error?.code,
      "invalid_response",
    );
  }
});

test("worker errors are typed and sanitized; bad limits never invoke extraction", async () => {
  for (const [error, code] of [
    [
      { name: "PasswordException", message: "hidden secret" },
      "password_required",
    ],
    [
      { name: "InvalidPDFException", message: "/private/file.pdf" },
      "invalid_pdf",
    ],
    [{ name: "NotFoundError" }, "unavailable_pdf"],
    [new Error("private document string"), "worker_error"],
  ] as const) {
    const f = fixture();
    f.source.extract = async () => {
      throw error;
    };
    const r = await f.service.extract(pub, { maxPages: null });
    assert.equal(r.error?.code, code);
    assert.doesNotMatch(
      formatExtraction(r),
      /hidden secret|private document string|private\/file/,
    );
  }
  const f = fixture();
  for (const maxPages of [0, -1, 2.5, NaN, Infinity]) {
    assert.equal(
      (await f.service.extract(pub, { maxPages })).error?.code,
      "invalid_request",
    );
  }
  assert.deepEqual(f.calls, []);
});

test("very large PDFs warn or cancel without an arbitrary extraction-size limit", async () => {
  const f = fixture([{ ...local, sizeBytes: LARGE_PDF_BYTES }]);
  const r = await f.service.extract(pub, {
    maxPages: 30,
    confirmLarge: () => false,
  });
  assert.equal(r.status, "cancelled");
  assert.deepEqual(f.calls, []);
  const approved = await f.service.extract(pub, {
    maxPages: 30,
    confirmLarge: () => true,
  });
  assert.equal(approved.status, "success");
  assert.match(approved.warnings.join(" "), /entire file/);
});

test("serializes a batch, continues after an exception and stops on a declined result", async () => {
  const f = fixture();
  let busy = false;
  let attempts = 0;
  f.source.extract = async () => {
    assert.equal(busy, false);
    busy = true;
    attempts++;
    try {
      await Promise.resolve();
      if (attempts === 1) throw new Error("worker failed");
      return response;
    } finally {
      busy = false;
    }
  };
  const statuses: string[] = [];
  await processSequentially(
    f.service,
    [pub, pub, pub],
    { maxPages: 30 },
    (result) => {
      statuses.push(result.status);
      return statuses.length < 2;
    },
  );
  assert.equal(attempts, 2);
  assert.deepEqual(statuses, ["failure", "success"]);
});

test("cancellation during native work drains the request and prevents further scheduling", async () => {
  const f = fixture();
  const signal = { stopped: false };
  let started!: () => void;
  const began = new Promise<void>((resolve) => {
    started = resolve;
  });
  let finish!: (value: unknown) => void;
  f.source.extract = async () => {
    f.calls.push(30);
    started();
    return new Promise((resolve) => {
      finish = resolve;
    });
  };
  let displayed = false;
  const batch = processSequentially(
    f.service,
    [pub, pub],
    { maxPages: 30, signal },
    () => {
      displayed = true;
      return true;
    },
  );
  await began;
  signal.stopped = true;
  finish(response);
  await batch;
  assert.deepEqual(f.calls, [30]);
  assert.equal(displayed, false);
  assert.equal(
    (await f.service.extract(pub, { maxPages: 30, signal })).status,
    "cancelled",
  );
});

test("only a bounded display preview is produced for long text", async () => {
  const sentence = "Über 😀 Forschung ";
  const text = sentence.repeat(20000);
  const r = await fixture([local], {
    text,
    extractedPages: 1,
    totalPages: 1,
  }).service.extract(pub, { maxPages: null });
  assert.equal(r.text, text);
  const report = formatExtraction(r);
  assert.ok(report.length < 1100);
  assert.match(report, /…$/);
});
