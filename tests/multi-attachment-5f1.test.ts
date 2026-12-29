/** Phase 5F.1 regression preparation only: do not execute during the active evaluation. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DocumentExtraction } from "../src/document/extraction.ts";
import type {
  AttachmentCandidate,
  PdfSource,
  Publication,
} from "../src/pdf/extraction.ts";
import type {
  DocumentEvidence,
  AttachmentEvidence,
  DocumentSection,
} from "../src/document/types.ts";
import { inferSourceRole } from "../src/document/roles.ts";
import {
  makePassages,
  attachmentDiagnostics,
  selectPassages,
  passageCost,
  principalPassage,
  type PublicationMetadata,
} from "../src/classification/evidence.ts";
import { citations } from "../src/classification/responses.ts";
import { observedSubjectYears } from "../src/classification/chronology.ts";
import { genreContext } from "../src/classification/genre.ts";
import { contextualSemanticEvidence } from "../src/semantic/quality.ts";
import { EmbeddingClient } from "../src/semantic/client.ts";
import { SemanticService } from "../src/semantic/service.ts";
import { semanticDefaults } from "../src/semantic/settings.ts";
import { memoryCache } from "../src/semantic/cache.ts";
import {
  Cancellation,
  LocalModelClient,
  type Transport,
} from "../src/llm/client.ts";
import {
  ZoteroPdfSource,
  type NativeItem,
  type PdfHost,
} from "../src/zotero/pdf-source.ts";
import { classifyPublication } from "../src/classification/pipeline.ts";
import { candidateReply } from "./fixtures/adjudication.ts";
import { engine, proposal } from "./fixtures/batch.ts";
import { jsonReport, markdownReport } from "../src/batch-reports.ts";
import type { Batch } from "../src/batch.ts";

const publication: Publication = {
  id: 1,
  libraryID: 1,
  key: "PARENT01",
  title: "Citizenship and disability in Germany",
};
const metadata: PublicationMetadata = {
  publication,
  title: publication.title,
  abstract:
    "A historical investigation of citizenship and disability in Germany.",
  itemType: "book",
  creators: ["author: Jane Example"],
  publicationDate: "2026",
  publicationPlace: "",
  publisher: "",
  container: "",
  language: "en",
};
const candidate = (
  id: number,
  title: string,
  format: AttachmentCandidate["format"] = "pdf",
): AttachmentCandidate => ({
  id,
  libraryID: 1,
  key: `SOURCE${id}`,
  title,
  filename: `${title}.${format}`,
  format,
  availability: "available",
  sizeBytes: 100,
});
const section = (
  text: string,
  id = "P1",
  kind: DocumentSection["kind"] = "body",
): DocumentSection => ({
  id,
  text,
  kind,
  location: `Physical PDF page ${id.slice(1)}`,
});
const primaryText = `${publication.title}\nThis book examines citizenship and disability in Germany during 1942–1945. The historical investigation develops an independently substantial account of exclusion and political belonging.`;
const reviewText = `The book examines citizenship and disability in Germany and explains political belonging as a substantive historical argument. The book uses oral history as its research method and reconstructs changing experiences.`;
function file(
  id: number,
  role: AttachmentEvidence["role"]["role"],
  text: string,
): AttachmentEvidence {
  return {
    attachment: candidate(
      id,
      role === "review"
        ? `Book review of ${publication.title}`
        : `${publication.title} ${role}`,
    ),
    status: "processed",
    role: {
      role,
      uncertain: role === "uncertain",
      reason: "Synthetic local role evidence",
    },
    sections: [section(text)],
    extractionMs: 0,
    warnings: [],
    incomplete: false,
  };
}
function evidence(files: AttachmentEvidence[]): DocumentEvidence {
  return {
    source: "pdf",
    attachments: files,
    sections: files.flatMap((f) => f.sections),
    extractionMs: 0,
    warnings: [],
    incomplete: false,
  };
}
function epubDocument(text: string): Document {
  const body = {
    nodeType: 1,
    localName: "body",
    childNodes: [{ nodeType: 3, nodeValue: text }],
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  return {
    querySelector: (selector: string) => (selector === "body" ? body : null),
    defaultView: null,
  } as unknown as Document;
}

test("extracts all directly discovered supported files sequentially without a chooser or role inference calls", async () => {
  const all = [
    candidate(2, publication.title),
    candidate(3, `Book review of ${publication.title}`),
    candidate(4, `${publication.title} Chapter 2`),
    candidate(5, `Supplement ${publication.title}`, "epub"),
    candidate(6, "Linked website", "unsupported"),
  ];
  const calls: number[] = [];
  let active = 0;
  const pdf: PdfSource = {
    discover: async () => {
      throw Error("Full inventory should be used");
    },
    discoverAttachments: async () => all,
    extract: async (_p, attachment) => {
      assert.equal(active++, 0);
      calls.push(attachment.id);
      await Promise.resolve();
      active--;
      return {
        text:
          attachment.id === 3
            ? reviewText
            : `${primaryText} Source ${attachment.id}`,
        extractedPages: 1,
        totalPages: 1,
      };
    },
  };
  const extraction = new DocumentExtraction(
    pdf,
    {
      discover: async () => [],
      resolveLocal: async (_p, a) => {
        calls.push(a.id);
        return "/synthetic/supplement.epub";
      },
    },
    () => ({
      async *getSectionDocuments() {
        yield {
          href: "supplement.xhtml",
          doc: epubDocument(
            "The book provides supplementary evidence about Germany and citizenship.",
          ),
        };
      },
      close() {},
    }),
  );
  const result = await extraction.extract(publication, {
    choose: () => {
      throw Error("Must not select just one file");
    },
    confirmLarge: () => true,
  });
  assert.deepEqual(calls, [2, 3, 4, 5]);
  assert.equal(result.source, "mixed");
  assert.equal(result.attachments?.length, 5);
  assert.equal(
    result.attachments?.filter((f) => f.status === "processed").length,
    4,
  );
  assert.equal(
    result.attachments?.find((f) => f.attachment.id === 6)?.status,
    "skipped",
  );
  assert.ok(
    result.sections.every(
      (s) => s.id.startsWith("A1-SOURCE") && s.location.includes("SOURCE"),
    ),
  );
});

test("failed, empty, inaccessible and duplicate attachments are explicit without hiding successful siblings", async () => {
  const main = candidate(2, publication.title);
  const candidates = [
    main,
    candidate(3, "Empty"),
    candidate(4, "Broken"),
    { ...candidate(5, "Missing"), availability: "missing" as const },
    main,
    candidate(6, "Copy of primary"),
  ];
  const extraction = new DocumentExtraction(
    {
      discover: async () => [],
      discoverAttachments: async () => candidates,
      extract: async (_p, a) => {
        if (a.id === 4) throw Error("Private native exception");
        return {
          text: a.id === 3 ? " " : primaryText,
          extractedPages: 1,
          totalPages: 1,
        };
      },
    },
    { discover: async () => [], resolveLocal: async () => "" },
    () => {
      throw Error("No EPUB expected");
    },
  );
  const result = await extraction.extract(publication, {
    choose: () => null,
    confirmLarge: () => true,
  });
  assert.equal(
    result.attachments?.filter((f) => f.status === "processed").length,
    1,
  );
  assert.equal(
    result.attachments?.filter((f) => f.status === "failed").length,
    2,
  );
  assert.equal(
    result.attachments?.filter((f) => f.status === "duplicate").length,
    2,
  );
  assert.ok(result.attachments?.find((f) => f.attachment.id === 5)?.reason);
  assert.ok(!JSON.stringify(result).includes("Private native exception"));
  assert.ok(result.sections.length > 0);
});

test("native inventory does not open unsupported files or unrelated children and tolerates disappearing attachments", async () => {
  const parent: NativeItem = {
    ...publication,
    isRegularItem: () => true,
    getDisplayTitle: () => publication.title,
    getAttachments: () => [2, 3, 4, 5],
  };
  let fileReads = 0;
  const attached = (
    id: number,
    supported = true,
    parentID = 1,
  ): NativeItem => ({
    ...candidate(id, "Native fixture"),
    parentID,
    attachmentPath: "storage:fixture.pdf",
    isRegularItem: () => false,
    getDisplayTitle: () => "Native fixture",
    isPDFAttachment: () => supported,
    isEPUBAttachment: () => false,
    getFilePathAsync: async () => {
      fileReads++;
      return "/synthetic/fixture.pdf";
    },
  });
  const items = new Map<number, NativeItem>([
    [1, parent],
    [2, attached(2)],
    [3, attached(3, false)],
    [5, attached(5, true, 99)],
  ]);
  const host: PdfHost = { Items: { getAsync: async (id) => items.get(id) } };
  const source = new ZoteroPdfSource(host, {
    stat: async () => ({ type: "regular", size: 100 }),
  });
  const inventory = await source.discoverAttachments(publication);
  assert.equal(inventory.length, 4);
  assert.equal(fileReads, 1);
  assert.equal(inventory.find((f) => f.id === 2)?.availability, "available");
  assert.equal(inventory.find((f) => f.id === 5)?.availability, "unsafe");
  assert.equal(inventory.find((f) => f.id === 4)?.availability, "unreadable");
});

test("single attachment passage text, identifiers, locations and chooser behavior are preserved", async () => {
  const extraction = new DocumentExtraction(
    {
      discover: async () => [candidate(2, publication.title)],
      extract: async () => ({
        text: primaryText,
        extractedPages: 1,
        totalPages: 1,
      }),
    },
    { discover: async () => [], resolveLocal: async () => "" },
    () => {
      throw Error("Unexpected EPUB");
    },
  );
  const result = await extraction.extract(publication, {
    choose: () => {
      throw Error("Single file should not prompt");
    },
    confirmLarge: () => true,
  });
  const actual = makePassages(metadata, result).map((p) => {
    const copy = { ...p };
    delete copy.source;
    return copy;
  });
  const legacy = makePassages(metadata, {
    source: "pdf",
    sections: result.sections,
    extractionMs: 0,
    warnings: [],
    incomplete: false,
  });
  assert.deepEqual(actual, legacy);
  assert.equal(result.source, "pdf");
});

test("cancellation drains the current extraction and schedules no following file", async () => {
  const signal = { stopped: false },
    calls: number[] = [];
  const extraction = new DocumentExtraction(
    {
      discover: async () => [candidate(2, "First"), candidate(3, "Second")],
      extract: async (_p, a) => {
        calls.push(a.id);
        signal.stopped = true;
        return { text: primaryText, extractedPages: 1, totalPages: 1 };
      },
    },
    { discover: async () => [], resolveLocal: async () => "" },
    () => {
      throw Error("Unexpected EPUB");
    },
  );
  await assert.rejects(
    extraction.extract(publication, {
      signal,
      choose: () => null,
      confirmLarge: () => true,
    }),
    /cancelled/iu,
  );
  assert.deepEqual(calls, [2]);
});

test("roles distinguish primary portions, reviews, supplements and uncertainty without changing the parent's form", () => {
  const infer = (title: string, text = primaryText) =>
    inferSourceRole(publication, candidate(2, title), [section(text)], false);
  assert.equal(infer(publication.title).role, "primary");
  assert.equal(infer(`${publication.title} Part 2`).role, "primary_portion");
  assert.equal(infer(`Book review of ${publication.title}`).role, "review");
  assert.equal(infer(`Supplement ${publication.title}`).role, "supplement");
  assert.equal(
    infer("Unknown notes", "No identifiable work is named.").uncertain,
    true,
  );
  const reviewOnly = makePassages(
    metadata,
    evidence([file(3, "review", reviewText)]),
  );
  const context = genreContext(metadata, reviewOnly);
  assert.equal(context.itemType, "book");
  assert.ok(
    !context.contextRefs.some(
      (id) => reviewOnly.find((p) => p.id === id)?.source?.role === "review",
    ),
  );
});

test("unrelated works and reviewers' own methods cannot become evidence about the parent", () => {
  const doc = evidence([
    file(2, "primary", primaryText),
    file(
      3,
      "review",
      "Another book examines ancient Egypt in 1200 BCE and employs archaeology.",
    ),
    file(
      4,
      "review",
      "The book discusses political belonging. I use oral history in my approach as the reviewer.",
    ),
  ]);
  const passages = makePassages(metadata, doc);
  const unrelated = passages.find((p) => p.source?.key === "SOURCE3")!;
  assert.equal(unrelated.source?.retrievalEligible, false);
  assert.ok(
    !observedSubjectYears(
      passages.filter((p) => p.source?.retrievalEligible !== false),
    ).includes("1200"),
  );
  const reviewer = passages.find((p) => p.source?.key === "SOURCE4")!;
  assert.equal(citations([reviewer.id], passages, "method").valid, false);
  assert.equal(citations([reviewer.id], passages, "genre").valid, false);
  const parentClaim = makePassages(
    metadata,
    evidence([file(3, "review", reviewText)]),
  ).find((p) => p.source)!;
  assert.equal(
    citations([parentClaim.id], [parentClaim], "method").valid,
    true,
  );
});

test("multiple reviews remain one corroborating group rather than independent proof", () => {
  const passages = makePassages(
    metadata,
    evidence([
      file(
        3,
        "review",
        "The book provides a detailed description of political belonging and citizenship in Germany, with substantive discussion of the wider setting and different institutions.",
      ),
      file(
        4,
        "review",
        "The book offers a lengthy description of political belonging and citizenship in Germany, with substantive discussion of the wider setting and different institutions.",
      ),
    ]),
  ).filter((p) => p.section);
  assert.equal(
    citations(
      passages.map((p) => p.id),
      passages,
      "subject",
    ).sufficient,
    false,
  );
  const semantic = contextualSemanticEvidence(
    passages.map((p) => ({ ref: p.id, score: 0.8 })),
    passages,
  );
  assert.equal(semantic.quality.supportRefs.length, 1);
  assert.equal(semantic.quality.eligible, false);
});

test("representative packet coverage reserves primary text within the unchanged context budget", () => {
  const main = file(2, "primary", primaryText);
  main.sections = Array.from({ length: 80 }, (_, i) =>
    section(
      `This book examines citizenship and disability in Germany. Primary chapter ${i}. ${"Substantive historical investigation of exclusion and political belonging. ".repeat(5)}`,
      `P${i + 1}`,
    ),
  );
  const reviews = [3, 4, 5].map((id) => {
    const f = file(id, "review", reviewText);
    f.sections = Array.from({ length: 40 }, (_, i) =>
      section(`${reviewText} Commentary ${id} section ${i}.`, `P${i + 1}`),
    );
    return f;
  });
  const all = makePassages(metadata, evidence([main, ...reviews]));
  const chosen = selectPassages(all, 18000);
  assert.ok(chosen.reduce((n, p) => n + passageCost(p), 0) <= 18000);
  const primary = chosen.filter((p) => p.section && principalPassage(p));
  const secondary = chosen.filter((p) => p.section && !principalPassage(p));
  assert.ok(primary.length > secondary.length);
  assert.ok(
    reviews.every((f) =>
      chosen.some((p) => p.source?.key === f.attachment.key),
    ),
  );
});

test("per-file scope and stable passage IDs survive references, attachment order changes and added files", () => {
  const main = file(2, "primary", primaryText);
  main.sections.push(
    section("References\nBibliographic material.", "P2", "backmatter"),
  );
  const chapter = file(
    4,
    "primary_portion",
    `${primaryText} Additional independently investigated chapter.`,
  );
  const a = makePassages(metadata, evidence([main, chapter]));
  const b = makePassages(
    metadata,
    evidence([file(3, "review", reviewText), chapter, main]),
  );
  assert.ok(a.some((p) => p.source?.key === "SOURCE4" && p.kind === "body"));
  assert.ok(!a.some((p) => p.text.includes("Bibliographic material")));
  assert.deepEqual(
    a.filter((p) => p.source?.key === "SOURCE2").map((p) => [p.id, p.text]),
    b.filter((p) => p.source?.key === "SOURCE2").map((p) => [p.id, p.text]),
  );
});

test("unchanged attachments reuse exact-input vectors and complete multi-file caches remain offline", async () => {
  const vocabulary = memoryCache();
  let saved: unknown;
  let offline = false;
  const documents = {
    read: async () => structuredClone(saved),
    write: async (v: unknown) => {
      saved = structuredClone(v);
    },
  };
  const calls: string[][] = [];
  const transport: Transport = async (_method, _url, raw) => {
    const input = (raw as { input: string[] }).input;
    calls.push(input);
    if (offline) throw Error("Offline fixture");
    return {
      status: 200,
      body: {
        model: "mock-embedding",
        data: input.map((text, index) => ({
          index,
          embedding: [text.length + 1, 1, 2],
        })),
      },
    };
  };
  const run = (doc: DocumentEvidence) =>
    new SemanticService(
      new EmbeddingClient(semanticDefaults, transport),
      vocabulary,
      documents,
    ).prepare(engine, makePassages(metadata, doc), new Cancellation());
  const main = file(2, "primary", primaryText);
  await run(evidence([main]));
  const before = calls.length;
  const added = await run(evidence([main, file(3, "review", reviewText)]));
  assert.equal(
    added.diagnostics.attachments?.find((a) => a.key === "SOURCE2")?.status,
    "hit",
  );
  assert.ok(
    (added.diagnostics.attachments?.find((a) => a.key === "SOURCE3")
      ?.embedded ?? 0) > 0,
  );
  const mainInputs = new Set(
    makePassages(metadata, evidence([main])).map((p) => p.text),
  );
  assert.ok(
    calls
      .slice(before)
      .flat()
      .every((input) => !mainInputs.has(input)),
  );
  offline = true;
  const warm = calls.length;
  const hit = await run(evidence([main, file(3, "review", reviewText)]));
  assert.equal(hit.diagnostics.status, "success");
  assert.equal(calls.length, warm);
  assert.ok(hit.diagnostics.attachments?.every((a) => a.status === "hit"));
  offline = false;
  const beforeEdit = calls.length;
  const editedReview = file(
    3,
    "review",
    reviewText +
      " The book develops an additional argument about political exclusion.",
  );
  const changed = await run(evidence([main, editedReview]));
  assert.equal(
    changed.diagnostics.attachments?.find((a) => a.key === "SOURCE2")?.status,
    "hit",
  );
  assert.ok(
    (changed.diagnostics.attachments?.find((a) => a.key === "SOURCE3")
      ?.embedded ?? 0) > 0,
  );
  assert.ok(
    calls
      .slice(beforeEdit)
      .flat()
      .every((input) => !mainInputs.has(input)),
  );
});

test("classification requests and consolidated diagnostics carry attachment provenance without separate role inference", async () => {
  const doc = evidence([
    file(2, "primary", primaryText),
    file(3, "review", reviewText),
  ]);
  const payloads: { messages: { role: string; content: string }[] }[] = [];
  const settings = {
    ...proposal().settings,
    maxRequests: 8,
    contextTokens: 16384,
  };
  const transport: Transport = async (_method, _url, raw) => {
    const request = raw as { messages: { role: string; content: string }[] };
    payloads.push(request);
    const payload = JSON.parse(request.messages[1]!.content);
    const response = payload.expectedIds
      ? candidateReply(engine, payload, ["geo.germany"])
      : { concepts: [], queries: [] };
    return {
      status: 200,
      body: {
        choices: [
          {
            finish_reason: "stop",
            message: { content: JSON.stringify(response) },
          },
        ],
      },
    };
  };
  const p = await classifyPublication(
    engine,
    metadata,
    doc,
    new LocalModelClient(settings, transport),
    new Cancellation(),
    undefined,
    Date.now(),
    { diagnostics: true },
  );
  assert.equal(p.attachments?.length, 2);
  assert.ok(
    payloads.every((request) =>
      request.messages[0]!.content.includes(
        "Classify the parent bibliographic publication",
      ),
    ),
  );
  assert.ok(
    payloads.some((request) =>
      request.messages[1]!.content.includes('"source"'),
    ),
  );
  assert.ok(p.inference.requests <= settings.maxRequests);
  const summary = attachmentDiagnostics(doc, makePassages(metadata, doc));
  assert.ok(summary.every((f) => f.passages > 0 && f.characters > 0));
  const batch: Batch = {
    version: 1,
    pluginVersion: "unreleased",
    id: "multi-source-fixture",
    timestamp: "2026-12-26T00:00:00Z",
    entries: [
      {
        ...publication,
        status: "Completed with unresolved issues",
        proposal: p,
        metadata,
        applied: 0,
      },
    ],
    elapsedMs: 1,
    finished: true,
    rejected: [],
  };
  const json = JSON.parse([...jsonReport(batch, engine)].join(""));
  assert.equal(json.publications[0].proposal.attachments.length, 2);
  const markdown = [...markdownReport(batch, engine)].join("");
  assert.ok(
    markdown.includes("Source attachments") && markdown.includes("SOURCE3"),
  );
  assert.ok(!markdown.includes(primaryText));
});
