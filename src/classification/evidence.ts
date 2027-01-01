import { finishWork } from "../cooperative.ts";
import type { Publication } from "../pdf/extraction.ts";
import type {
  DocumentEvidence,
  PassageSource,
  AttachmentDiagnostics,
} from "../document/types.ts";
import { passageSource } from "../document/roles.ts";

export interface PublicationMetadata {
  publication: Publication;
  title: string;
  abstract: string;
  itemType: string;
  creators: readonly string[];
  publicationDate: string;
  publicationPlace: string;
  publisher: string;
  container: string;
  language: string;
}
export interface Passage {
  id: string;
  location: string;
  text: string;
  kind: "title" | "abstract" | "item-type" | "body" | "contents";
  section?: string;
  strategic?: boolean;
  /** Primary front matter retained only as publication-form evidence. */
  publicationForm?: boolean;
  researchScope?: boolean;
  source?: PassageSource;
}

export function normalizeQuote(text: string): string {
  return text.normalize("NFC").replace(/\s+/gu, " ").trim();
}

/** Date evidence in prose, excluding bibliographic parentheses and archival
 * identifiers such as 1939/45. Keep parenthesized calendar ranges themselves. */
export function subjectDateText(text: string): string {
  return text
    .replace(/\([^)]*\)/gu, (part) =>
      /[\p{L}][^)]*\b\d{3,4}\b/u.test(part) || /^\(\s*\d{3,4}\s*\)$/u.test(part)
        ? " "
        : part,
    )
    .replace(/\b\d{3,4}\/\d{1,4}\b/gu, " ")
    .replace(
      /\b\d{1,3}\s+[\p{L}-]*(?:archiv|bibliothek|archives|library)\b[\s\S]*$/giu,
      " ",
    );
}

function chunks(text: string, max = 420): string[] {
  const result: string[] = [];
  let offset = 0;
  while (offset < text.length) {
    let end = Math.min(offset + max, text.length);
    if (end < text.length) {
      const boundary = text.lastIndexOf(" ", end);
      if (boundary > offset + max / 2) end = boundary;
    }
    const part = text.slice(offset, end).trim();
    if (part) result.push(part);
    offset = end;
  }
  return result;
}

export interface DocumentScope {
  startIndex: number;
  matchedChapter: boolean;
  excludedLeadingSections: string[];
}
/** A chapter attachment can include its parent volume's cover, preface and TOC. */
export function documentScope(
  metadata: PublicationMetadata,
  document: DocumentEvidence,
): DocumentScope {
  const fold = (text: string) =>
    text
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  const title = fold(metadata.title);
  let startIndex = 0,
    matchedChapter = false;
  if (
    document.source === "pdf" &&
    metadata.itemType === "bookSection" &&
    title.split(" ").length >= 5
  ) {
    const match = document.sections.findIndex((section) => {
      if (
        section.kind === "contents" ||
        /(?:inhaltsverzeichnis|table of contents)/iu.test(
          section.text.slice(0, 250),
        )
      )
        return false;
      const index = fold(section.text.slice(0, 1000)).indexOf(title);
      return index >= 0 && index <= 60;
    });
    if (match >= 0) {
      startIndex = match;
      matchedChapter = true;
    }
  }
  return {
    startIndex,
    matchedChapter,
    excludedLeadingSections: document.sections
      .slice(0, startIndex)
      .map((s) => s.id),
  };
}

export function principalPassage(p: Passage): boolean {
  return (
    !p.source ||
    p.source.role === "primary" ||
    p.source.role === "primary_portion"
  );
}

/** Each file is scoped/chunked independently, so headers/references never leak between files. */
export function makePassages(
  metadata: PublicationMetadata,
  document: DocumentEvidence,
): Passage[] {
  return finishWork(makePassagesWork(metadata, document));
}

export function* makePassagesWork(
  metadata: PublicationMetadata,
  document: DocumentEvidence,
): Generator<void, Passage[]> {
  if (!document.attachments)
    return yield* makeSinglePassages(metadata, document);
  const files = document.attachments.filter(
    (f) => f.status === "processed" && f.attachment.format !== "unsupported",
  );
  const multi = files.length > 1;
  const passages = yield* makeSinglePassages(metadata, {
    ...document,
    sections: [],
  });
  for (const file of files) {
    const native = yield* makeSinglePassages(metadata, {
      source: file.attachment.format === "epub" ? "epub" : "pdf",
      sections: file.sections,
      extractionMs: file.extractionMs,
      warnings: file.warnings,
      incomplete: file.incomplete,
    });
    const principal =
      file.role.role === "primary" || file.role.role === "primary_portion";
    const prefix = multi
      ? `A${file.attachment.libraryID}-${file.attachment.key}-`
      : "";
    for (const [index, p] of native.entries()) {
      if (index % 32 === 0) yield;
      if (!p.section) continue;
      const source = passageSource(
        metadata.publication,
        file,
        p.text,
        multi || !principal,
        metadata.creators,
      );
      passages.push({
        ...p,
        id: prefix + p.id,
        section: prefix + p.section,
        location: multi
          ? `${file.attachment.filename ?? file.attachment.title} [${file.attachment.libraryID}:${file.attachment.key}] — ${p.location}`
          : p.location,
        ...(principal ? {} : { researchScope: false }),
        source,
      });
    }
  }
  return passages;
}

export function attachmentDiagnostics(
  document: DocumentEvidence,
  passages: readonly Passage[],
  used?: ReadonlySet<string>,
): AttachmentDiagnostics[] {
  return (document.attachments ?? []).map((file) => {
    const own = passages.filter(
      (p) =>
        p.source?.libraryID === file.attachment.libraryID &&
        p.source.key === file.attachment.key,
    );
    return {
      attachment: file.attachment,
      status: file.status,
      reason: file.reason,
      duplicateOf: file.duplicateOf,
      role: file.role,
      sections: file.sections.length,
      characters: file.sections.reduce((n, s) => n + s.text.length, 0),
      passages: own.length,
      eligiblePassages: own.filter((p) => p.source?.retrievalEligible !== false)
        .length,
      ...(used
        ? { usedPassages: own.filter((p) => used.has(p.id)).length }
        : {}),
      extractionMs: file.extractionMs,
      warnings: file.warnings,
    };
  });
}

function* makeSinglePassages(
  metadata: PublicationMetadata,
  document: DocumentEvidence,
): Generator<void, Passage[]> {
  const passages: Passage[] = [];
  const scope = documentScope(metadata, document);
  for (const [field, value] of [
    ["title", metadata.title],
    ["abstract", metadata.abstract],
    ["item-type", metadata.itemType],
  ] as const) {
    chunks(normalizeQuote(value)).forEach((text, index) =>
      passages.push({
        id: `M-${field}-${index + 1}`,
        location: `Bibliographic ${field}`,
        kind: field,
        text,
      }),
    );
  }
  // Page-edge headers, download notices and explicit terminal reference
  // sections can swamp lexical retrieval. Treat only strong structural cues
  // as exclusions, preserving ambiguous prose for review.
  const edgeCounts = new Map<string, number>();
  const linesFor = (text: string) =>
    text
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter(Boolean);
  if (document.source === "pdf") {
    for (const section of document.sections) {
      yield;
      const lines = linesFor(section.text);
      for (const line of new Set([...lines.slice(0, 2), ...lines.slice(-2)])) {
        if (line.length <= 130)
          edgeCounts.set(line, (edgeCounts.get(line) ?? 0) + 1);
      }
    }
  }
  const scopeStop = new Set([
    "this",
    "that",
    "with",
    "from",
    "during",
    "chapter",
    "study",
    "historical",
    "history",
  ]);
  const scopeStems = [
    ...new Set(
      (
        metadata.title
          .normalize("NFKC")
          .toLowerCase()
          .match(/[\p{L}]{4,}/gu) ?? []
      )
        .filter((word) => !scopeStop.has(word))
        .map((word) => word.slice(0, 5)),
    ),
  ];
  let concluding = false;
  let terminalBackmatter = false;
  for (const [sectionIndex, section] of document.sections.entries()) {
    yield;
    if (sectionIndex < scope.startIndex) continue;
    let lines = linesFor(section.text);
    const heading = section.heading ?? lines[0] ?? "";
    const backHeading =
      /^(?:bibliograph(?:y|ie)|references|works cited|literaturverzeichnis|quellenverzeichnis|index|register|personenregister|sachregister|selected bibliography|endnotes|notes|anmerkungen)\s*$/iu;
    const chapter =
      /^(?:(?:chapter|kapitel)\s+\d+|(?:intro(?:duction)?|einleitung|conclusion|concluding remarks|schluss(?:betrachtung)?|fazit|ausblick)\b)/iu.test(
        heading,
      );
    // Edited collections can have a reference list after every chapter.
    // A subsequent explicit chapter heading ends the reference run.
    if (chapter && !scope.matchedChapter) terminalBackmatter = false;
    if (
      document.source === "pdf" &&
      sectionIndex >= document.sections.length * 0.65 &&
      section.kind === "backmatter"
    )
      terminalBackmatter = true;
    if (section.kind === "frontmatter" && metadata.itemType === "book") {
      chunks(normalizeQuote(section.text)).forEach((text, index) => {
        if (
          !/\b(?:edited by|editors?\s*:|herausgegeben von|sous la direction de|contributors|essays by|chapters by|this monograph|this edition|critical edition|documentary edition|this collection)\b/iu.test(
            text,
          )
        )
          return;
        passages.push({
          id: `${section.id}-form-${index + 1}`,
          location: section.location,
          kind: "item-type",
          publicationForm: true,
          strategic: true,
          section: section.id,
          text,
        });
      });
    }
    if (
      section.kind === "frontmatter" ||
      section.kind === "backmatter" ||
      (document.source === "epub" && backHeading.test(heading)) ||
      terminalBackmatter
    )
      continue;
    const referenceIndex = lines.findIndex((line) => backHeading.test(line));
    const referencesFollow =
      document.source === "pdf" &&
      sectionIndex >= document.sections.length * 0.5 &&
      referenceIndex >= 0;
    if (referencesFollow) lines = lines.slice(0, referenceIndex);
    const strategic =
      section.kind === "contents" ||
      !!section.heading ||
      chapter ||
      (scope.matchedChapter && sectionIndex === scope.startIndex) ||
      lines.some((line) =>
        /^(?:\d+\s+)?(?:introduction|conclusion|concluding remarks|fazit|schlussbetrachtung)$/iu.test(
          line,
        ),
      );
    const clean = lines
      .filter((line, index) => {
        if (
          index >= lines.length - 4 &&
          ((/\b(?:E-Mail:|ORCID:)/iu.test(line) &&
            /\b(?:department|university|universität|fakultät)\b/iu.test(
              line,
            )) ||
            (/https?:\/\/doi\./iu.test(line) &&
              /\((?:Hrsg|Eds?)\./u.test(line)))
        )
          return false;
        if (
          /^\d{1,3}\s+(?:For\b|See\b|“|"|Some examples\b|The oeuvre\b)/u.test(
            line,
          )
        )
          return false;
        if (
          /^(?:Downloaded from https?:|©|Copyright\b|ISBN\b|E-Mail:|For commercial re-use)/iu.test(
            line,
          )
        )
          return false;
        return !(
          (index < 2 || index >= lines.length - 2) &&
          (edgeCounts.get(line) ?? 0) >= 3
        );
      })
      .join(" ");
    if (referencesFollow) terminalBackmatter = true;
    const normalizedClean = normalizeQuote(clean);
    const conclusionHeading = lines.find((line) =>
      /^(?:\d+\s+)?(?:conclusion|concluding remarks|fazit|schlussbetrachtung)$/iu.test(
        line,
      ),
    );
    const conclusionOffset = conclusionHeading
      ? normalizedClean.indexOf(conclusionHeading)
      : -1;
    const wasConcluding = concluding;
    if (conclusionOffset >= 0) concluding = true;
    let offset = 0;
    for (const [index, text] of chunks(normalizedClean).entries()) {
      if (index % 32 === 0) yield;
      const position = normalizedClean.indexOf(text, offset);
      offset = position + text.length;
      // High density of citation markers/DOIs indicates reference fragments,
      // even when a PDF worker does not preserve the bibliography heading.
      const citationMarkers =
        text.match(
          /(?:https?:\/\/|doi:|\b(?:pp?\.|vol\.|ibid\.|op\. cit\.)\s*\d|\b10\.\d{4,}\/)/giu,
        )?.length ?? 0;
      if (citationMarkers >= 3) continue;
      const folded = text.normalize("NFKC").toLowerCase();
      const researchScope =
        scope.matchedChapter &&
        (sectionIndex <= scope.startIndex + 1 ||
          wasConcluding ||
          (conclusionOffset >= 0 && position >= conclusionOffset)) &&
        scopeStems.filter((stem) => folded.includes(stem)).length >= 3 &&
        /\b(?:examin\w*|explor\w*|investigat\w*|analy[sz]\w*|argu\w*|reconstruct\w*|mobiliz\w*|compar\w*|weaponiz\w*|represent\w*|explain\w*|reveal\w*|transform\w*|structur\w*)\b/iu.test(
          text,
        );
      passages.push({
        id: `${section.id}-${index + 1}`,
        location: `${section.location}, excerpt ${index + 1}`,
        kind: section.kind === "contents" ? "contents" : "body",
        text,
        section: section.id,
        strategic:
          (strategic && (index === 0 || section.kind === "contents")) ||
          (sectionIndex <= 2 &&
            /\b(?:edited by|editors?\s*:|herausgegeben von|sous la direction de)\s+\p{L}/iu.test(
              text,
            )),
        ...(researchScope ? { researchScope: true } : {}),
      });
    }
  }
  return passages;
}

/** Explicit authorial argument counts as qualitative scope evidence, even in
 * one passage. Structural placement strengthens retrieval, not semantic proof. */
export function explicitResearchArgument(text: string): boolean {
  return /\b(?:(?:this|the present|our) (?:article|study|book|chapter|essay|paper|analysis|research) (?:examines|explores|investigates|focuses|argues|analyses|analyzes|asks|considers|traces|addresses|shows|demonstrates)|(?:I|we) (?:argue|show|demonstrate|contend|suggest)|(?:dieser beitrag|diese studie|dieses buch|dieses kapitel) (?:untersucht|analysiert|zeigt)|(?:ich|wir) (?:argumentier\w*|zeig\w*))\b/iu.test(
    text,
  );
}

const evidenceStopWords = new Set(
  "the and with from that this history historical study studies approach analysis scholarly research der die das und von des".split(
    " ",
  ),
);
const foldEvidence = (s: string) => s.normalize("NFKC").toLowerCase();
const evidenceWords = (text: string) =>
  (text.match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(
    (w) => !evidenceStopWords.has(w),
  );

/** Index invariant passage features once for a publication's candidate ranking. */
export function* candidatePassageIndex(
  passages: readonly Passage[],
): Generator<void, ReturnType<typeof passageRanker>> {
  const indexed: Parameters<typeof passageRanker>[0][number][] = [];
  for (const p of passages) {
    if (
      p.source?.retrievalEligible === false ||
      p.kind === "item-type" ||
      p.kind === "contents"
    )
      continue;
    if (indexed.length % 64 === 0) yield;
    const text = foldEvidence(p.text);
    indexed.push({
      p,
      text,
      words: new Set(evidenceWords(text)),
      scope: explicitResearchArgument(p.text) || p.researchScope,
      principal: Number(principalPassage(p)),
    });
  }
  return passageRanker(indexed);
}

function passageRanker(
  indexed: readonly {
    p: Passage;
    text: string;
    words: ReadonlySet<string>;
    scope?: boolean;
    principal: number;
  }[],
) {
  // Rank each candidate independently of the packet budget. Keep concept
  // matches and cited passages even when no approved label matches.
  return function* rank(
    queries: readonly string[],
    definition = "",
    refs: readonly string[] = [],
  ): Generator<void, Passage[]> {
    const context = new Set(evidenceWords(foldEvidence(definition)));
    const cited = new Set(refs);
    const prepared = queries.map((q) => {
      const text = foldEvidence(q);
      return { phrase: q.length >= 3 ? text : "", words: evidenceWords(text) };
    });
    const ranked: { p: Passage; principal: number; score: number }[] = [];
    for (const [i, { p, text, words, scope, principal }] of indexed.entries()) {
      if (i % 128 === 0) yield;
      let relevance = 0;
      for (const query of prepared) {
        let hits = 0;
        for (const word of query.words) if (words.has(word)) hits++;
        const score =
          (query.phrase && text.includes(query.phrase) ? 12 : 0) +
          (query.words.length && hits / query.words.length >= 0.5
            ? hits * 2
            : 0);
        relevance = Math.max(relevance, score);
      }
      let conceptual = 0;
      for (const word of context) if (words.has(word)) conceptual++;
      const citation = cited.has(p.id);
      if (relevance > 0 || conceptual >= 3 || citation)
        ranked.push({
          p,
          principal,
          score:
            relevance +
            (conceptual >= 3 ? Math.min(5, conceptual) : 0) +
            (citation ? 12 : 0) +
            (scope ? 8 : 0) +
            (p.strategic ? 1 : 0),
        });
    }
    // Stable sort preserves source order for equal scores.
    return ranked
      .sort((a, b) => b.principal - a.principal || b.score - a.score)
      .map(({ p }) => p);
  };
}

export function candidatePassages(
  passages: readonly Passage[],
  queries: readonly string[],
  definition = "",
  refs: readonly string[] = [],
): Passage[] {
  return finishWork(
    finishWork(candidatePassageIndex(passages))(queries, definition, refs),
  );
}

export function passageCost(passage: Passage): number {
  return (
    passage.text.length +
    passage.location.length +
    passage.id.length +
    60 +
    (passage.source?.contextual ? JSON.stringify(passage.source).length : 0)
  );
}

export function selectPassages(
  passages: readonly Passage[],
  maxChars: number,
  seen: ReadonlySet<string> = new Set(),
  queries: readonly string[] = [],
): Passage[] {
  const eligible = passages.filter(
    (p) => p.source?.retrievalEligible !== false,
  );
  const groups = new Set(
    eligible.flatMap((p) =>
      p.source ? [`${p.source.libraryID}:${p.source.key}`] : [],
    ),
  );
  if (groups.size <= 1)
    return selectSinglePassages(eligible, maxChars, seen, queries);
  const selected: Passage[] = [],
    ids = new Set(seen);
  let remaining = maxChars;
  const add = (items: readonly Passage[]) => {
    for (const p of items)
      if (!ids.has(p.id) && passageCost(p) <= remaining) {
        selected.push(p);
        ids.add(p.id);
        remaining -= passageCost(p);
      }
  };
  // Principal text gets at least two thirds of a constrained packet. Allocation
  // is per file (not per review count); unused capacity is offered to siblings.
  const primary = eligible.filter((p) => principalPassage(p));
  add(eligible.filter((p) => !p.section));
  const firstPrincipal = primary.find((p) => p.section && !ids.has(p.id));
  const primaryBudget = Math.min(
    remaining,
    Math.max(
      Math.floor((remaining * 2) / 3),
      firstPrincipal ? passageCost(firstPrincipal) : 0,
    ),
  );
  const roundRobin = (pool: readonly Passage[], budget: number) => {
    const bySource = new Map<string, Passage[]>();
    for (const p of pool.filter((p) => p.section)) {
      const key = p.source ? `${p.source.libraryID}:${p.source.key}` : "legacy";
      let rows = bySource.get(key);
      if (!rows) bySource.set(key, (rows = []));
      rows.push(p);
    }
    const ranked = [...bySource.values()].map((ps) =>
      selectSinglePassages(ps, budget, ids, queries),
    );
    let spent = 0;
    for (let index = 0; ranked.some((rows) => rows[index]); index++)
      for (const rows of ranked) {
        const p = rows[index];
        if (
          p &&
          !ids.has(p.id) &&
          spent + passageCost(p) <= budget &&
          passageCost(p) <= remaining
        ) {
          add([p]);
          spent += passageCost(p);
        }
      }
  };
  roundRobin(primary, primaryBudget);
  roundRobin(
    eligible.filter((p) => !principalPassage(p)),
    remaining,
  );
  add(selectSinglePassages(primary, remaining, ids, queries));
  add(selectSinglePassages(eligible, remaining, ids, queries));
  return selected.sort((a, b) => eligible.indexOf(a) - eligible.indexOf(b));
}

function selectSinglePassages(
  passages: readonly Passage[],
  maxChars: number,
  seen: ReadonlySet<string> = new Set(),
  queries: readonly string[] = [],
): Passage[] {
  const chosen: Passage[] = [];
  let used = 0;
  const added = new Set<string>();
  function add(p: Passage): void {
    if (added.has(p.id) || seen.has(p.id) || used + passageCost(p) > maxChars)
      return;
    chosen.push(p);
    added.add(p.id);
    used += passageCost(p);
  }
  const metadata = passages.filter((p) => !p.section);
  const document = passages.filter((p) => p.section && !seen.has(p.id));
  // Metadata always gets an opportunity, and a complete short publication is
  // passed through in reading order when it fits.
  for (const p of metadata) add(p);
  if (document.reduce((sum, p) => sum + passageCost(p), 0) + used <= maxChars) {
    for (const p of document) add(p);
    return chosen;
  }
  if (queries.length) {
    // Rank passages independently per candidate expression. Round robin the
    // matches so a frequent broad term cannot consume the entire allocation.
    const normalize = (text: string) => text.normalize("NFKC").toLowerCase();
    const words = (text: string) =>
      normalize(text).match(/[\p{L}\p{N}]{3,}/gu) ?? [];
    const stop = new Set([
      "the",
      "and",
      "history",
      "historical",
      "der",
      "die",
      "das",
      "und",
      "von",
      "des",
    ]);
    const indexed = document.map((p) => ({
      p,
      text: normalize(p.text),
      words: new Set(words(p.text)),
    }));
    const ranked = [...new Set(queries)].map((query) => {
      const phrase = normalize(query);
      const tokens = words(query).filter((w) => !stop.has(w));
      return indexed
        .map(({ p, text, words: haystack }) => ({
          p,
          score:
            (phrase.length >= 3 && text.includes(phrase) ? 8 : 0) +
            tokens.filter((w) => haystack.has(w)).length +
            (p.strategic ? 0.25 : 0),
        }))
        .filter((r) => r.score >= 1)
        .sort((a, b) => b.score - a.score)
        .slice(0, 8);
    });
    const targetedEnd = used + Math.floor((maxChars - used) * 0.65);
    for (let rank = 0; rank < 8; rank++) {
      for (const list of ranked) {
        const p = list[rank]?.p;
        if (p && used + passageCost(p) <= targetedEnd) add(p);
      }
    }
  }
  // Reserve a share for explicit structural signposts, while still sampling
  // the middle and end. Deduplicated IDs retain stable source references.
  const structuralEnd = used + Math.floor((maxChars - used) * 0.35);
  for (const p of document.filter((p) => p.strategic)) {
    if (used + passageCost(p) <= structuralEnd) add(p);
  }
  const remaining = document.filter((p) => !added.has(p.id));
  // Evenly spaced representatives, then fill remaining room deterministically.
  const slots = Math.max(1, Math.floor((maxChars - used) / 500));
  for (let i = 0; i < slots; i++) {
    const index =
      slots === 1
        ? Math.floor((remaining.length - 1) / 2)
        : Math.round((i * (remaining.length - 1)) / (slots - 1));
    const p = remaining[index];
    if (p) add(p);
  }
  for (const p of remaining) add(p);
  return chosen.sort((a, b) => passages.indexOf(a) - passages.indexOf(b));
}

export function metadataContext(metadata: PublicationMetadata) {
  // These contextual fields inform identification only. They are deliberately
  // absent from the citation/reference list.
  return {
    creators: metadata.creators.slice(0, 20).map((v) => v.slice(0, 160)),
    publicationDate: metadata.publicationDate.slice(0, 100),
    publicationPlace: metadata.publicationPlace.slice(0, 150),
    publisher: metadata.publisher.slice(0, 150),
    container: metadata.container.slice(0, 200),
    language: metadata.language.slice(0, 80),
  };
}
