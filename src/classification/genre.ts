import type { Term } from "../vocabulary/types.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import {
  explicitResearchArgument,
  principalPassage,
  type Passage,
  type PublicationMetadata,
} from "./evidence.ts";
import { createInventory, type CandidateRecord } from "./adjudication.ts";

export function genreRole(term: Pick<Term, "definition" | "facet">): string {
  if (term.facet !== "genre") return "other";
  const text = term.definition.toLowerCase();
  if (
    /sustained.*(?:scholarly|research).*investigation|focused.*scholarly investigation/u.test(
      text,
    )
  )
    return "focused_research";
  if (/bounded case/u.test(text)) return "bounded_case";
  if (/broad.*(?:overview|survey)/u.test(text)) return "overview";
  if (/compare cases|compare.*phenomena/u.test(text))
    return "comparative_design";
  if (/pedagog|instructional work/u.test(text)) return "pedagogy";
  if (/consultation.*information/u.test(text)) return "reference";
  if (/multiple contributors/u.test(text)) return "edited_collection";
  if (/evaluating or developing research methods/u.test(text))
    return "methodological_study";
  return "other";
}
export function researchPurpose(p: Passage): boolean {
  return (
    principalPassage(p) &&
    (!!p.researchScope ||
      explicitResearchArgument(p.text) ||
      /\b(?:(?:this|our|the present) (?:book|monograph|chapter|article|study|work|research) (?:investigates|examines|explores|argues|analy[sz]es|focuses|draws on|uses|offers)|(?:I|we) (?:set out|aim|draw on)|(?:dieses buch|dieser beitrag|diese studie|dieses kapitel) (?:untersucht|analysiert|erforscht))\b/iu.test(
        p.text,
      ))
  );
}
export function genreContext(
  metadata: PublicationMetadata,
  passages: readonly Passage[],
) {
  passages = passages.filter(principalPassage);
  const context = passages
    .filter(
      (p) =>
        p.kind === "title" ||
        p.kind === "abstract" ||
        p.kind === "item-type" ||
        p.kind === "contents" ||
        (p.kind === "body" && (p.strategic || researchPurpose(p))),
    )
    .slice(0, 12);
  return {
    itemType: metadata.itemType,
    creators: metadata.creators,
    publicationForm: publicationForm(metadata, passages),
    contextRefs: context.map((p) => p.id),
    instruction:
      "Bibliographic type is evidence of format, not conclusive proof of scholarly genre. Assess this publication's stated research question, purpose and structure. Focused original investigation of a bounded problem is not a historical survey merely because it narrates events, covers several regions, or summarizes its own topic. Surveys need a broad overview purpose; textbooks a pedagogical purpose; reference works consultation; research reviews scholarship as their object. A chapter is not its parent collection. Multiple genres need independent warrants. An edited collection of independent contributions is incompatible with monograph form even when thematically coherent. Creator roles alone are inconclusive; use representative structure. A monograph can also be a historiographical intervention. If form evidence conflicts or is incomplete, preserve uncertainty for review.",
  };
}
export function addGenreHypotheses(
  engine: VocabularyEngine,
  inventory: CandidateRecord[],
  metadata: PublicationMetadata,
  passages: readonly Passage[],
) {
  passages = passages.filter(principalPassage);
  const body = passages.filter(
    (p) => p.kind === "body" && p.text.length >= 100,
  );
  const frame = body.find(researchPurpose) ?? body.find((p) => p.strategic);
  const structure = passages.find((p) => p.kind === "contents");
  const abstract = passages.find((p) => p.kind === "abstract");
  const formRefs = editorialEvidence(passages);
  if (!frame && !abstract && !structure && !formRefs.length) return;
  const roles = new Set<string>();
  if (metadata.itemType === "book") {
    const form = publicationForm(metadata, passages);
    roles.add(
      form === "edited_collection" ? "edited_collection" : "focused_research",
    );
    if (formRefs.length) roles.add("edited_collection");
  }
  if (["bookSection", "journalArticle"].includes(metadata.itemType))
    roles.add("bounded_case");
  if (
    passages.some(
      (p) =>
        (p.kind === "title" || p.kind === "abstract" || researchPurpose(p)) &&
        /\b(?:compar\w*|vergleich\w*)\b/iu.test(p.text),
    )
  )
    roles.add("comparative_design");
  for (const term of engine.vocabulary.terms.filter(
    (t) => t.facet === "genre" && roles.has(genreRole(t)),
  )) {
    let c = inventory.find((c) => c.id === term.id);
    if (!c) {
      c = createInventory(
        engine,
        [
          {
            facet: "genre",
            candidates: [
              {
                id: term.id,
                rank: Number.MAX_SAFE_INTEGER,
                score: null,
                priority: false,
                signals: [],
              },
            ],
          },
        ],
        passages,
        false,
        [],
      )[0]!;
      inventory.push(c);
    }
    const refs = [
      ...new Set(
        [
          ...formRefs.map((p) => p.id),
          passages.find((p) => p.kind === "item-type")?.id,
          abstract?.id,
          frame?.id,
          structure?.id,
        ].filter((r): r is string => !!r),
      ),
    ].slice(0, 4);
    c.genreGuidance = {
      role: genreRole(term),
      evidenceRefs: refs,
      reason: `Bibliographic ${metadata.itemType} plus representative research/purpose/structure evidence; hypothesis only`,
    };
    c.evidenceRefs = [...new Set([...refs, ...c.evidenceRefs])];
  }
}
export function genreSupport(
  term: Pick<Term, "definition" | "facet">,
  passages: readonly Passage[],
  refs: readonly string[],
) {
  const role = genreRole(term),
    cited = passages.filter((p) => principalPassage(p) && refs.includes(p.id));
  const overview = cited.some((p) => {
    const cue =
      /\b(?:survey|overview|broad introduction|panoram\w*|überblick|einführ\w*)\b/iu.test(
        p.text,
      );
    return (
      cue &&
      (["title", "abstract"].includes(p.kind) ||
        /\b(?:(?:this|our|the present|intended|purpose|aim)|(?:dies\w*|ziel))\b/iu.test(
          p.text,
        ))
    );
  });
  const focus =
    cited.some(
      (p) => ["abstract", "body"].includes(p.kind) && researchPurpose(p),
    ) ||
    cited.filter((p) => p.kind === "body" && p.text.length >= 120).length >= 2;
  const valid =
    role === "overview"
      ? overview
      : ["focused_research", "bounded_case"].includes(role)
        ? focus
        : true;
  return {
    valid,
    issue: valid
      ? undefined
      : `Publication genre purpose not established (${role}); topical coverage or bibliographic type alone is insufficient.`,
  };
}

/** Primary title-page/editor cues plus contributor structure, never an attached
 * review's description or Zotero creator roles alone. */
export function editorialEvidence(passages: readonly Passage[]): Passage[] {
  const primary = passages.filter(
    (p) => principalPassage(p) && p.source?.retrievalEligible !== false,
  );
  const front = primary.filter(
    (p) =>
      p.kind === "title" ||
      p.publicationForm ||
      p.kind === "abstract" ||
      p.kind === "contents" ||
      (p.kind === "body" && p.strategic),
  );
  const editors = front.filter((p) =>
    /\b(?:edited by|editors?\s*:|herausgegeben von|sous la direction de)\s+\p{L}/iu.test(
      p.text,
    ),
  );
  return editors;
}
export function editorialStructure(passages: readonly Passage[]): Passage[] {
  const editors = editorialEvidence(passages);
  const front = passages.filter(
    (p) =>
      principalPassage(p) &&
      p.source?.retrievalEligible !== false &&
      (p.publicationForm ||
        ["title", "abstract", "contents"].includes(p.kind) ||
        (p.kind === "body" && p.strategic)),
  );
  const contributors = front.filter((p) =>
    /\b(?:contributors|multiple (?:authors|contributors)|essays by|chapters by|edited (?:scholarly )?(?:collection|volume)|sammelband)\b/iu.test(
      p.text,
    ),
  );
  return editors.length && contributors.length
    ? [...new Set([...editors, ...contributors])]
    : [];
}

/** Narrow publication-form evidence; editors alone may describe an edited edition. */
export function publicationForm(
  metadata: PublicationMetadata,
  passages: readonly Passage[],
): "edited_collection" | "monograph" | "uncertain" {
  passages = passages.filter(principalPassage);
  if (metadata.itemType !== "book") return "uncertain";
  const editor = metadata.creators.some((c) => /^editor:/iu.test(c));
  const author = metadata.creators.some((c) => /^author:/iu.test(c));
  const representative = passages.filter(
    (p) =>
      ["abstract", "contents"].includes(p.kind) ||
      (p.kind === "body" && (p.strategic || researchPurpose(p))),
  );
  const collection = representative.some((p) =>
    /\b(?:edited (?:scholarly )?(?:collection|volume)|multiple (?:authors|contributors)|essays by|chapters by|contributors to|sammelband|beitr(?:äge|aegen) verschiedener)\b/iu.test(
      p.text,
    ),
  );
  const monograph = representative.some((p) =>
    /\b(?:this|our|the present) (?:monograph|single[- ]authored (?:book|study))\b/iu.test(
      p.text,
    ),
  );
  const edition = representative.some((p) =>
    /\b(?:critical edition|documentary edition|edition of|edited historical documents)\b/iu.test(
      p.text,
    ),
  );
  if ((collection && monograph) || edition) return "uncertain";
  if (editorialStructure(passages).length && !monograph)
    return "edited_collection";
  if (collection && (editor || !author)) return "edited_collection";
  if (monograph && author && !editor) return "monograph";
  return "uncertain";
}

/** Preserve raw judgments/accounting; withhold conflicting validated assignments. */
export function enforceGenreConsistency(
  engine: VocabularyEngine,
  inventory: CandidateRecord[],
  metadata: PublicationMetadata,
  passages: readonly Passage[],
) {
  const positive = inventory.filter(
    (c) => c.validationStatus === "accepted" && c.dimension === "genre",
  );
  const focused = positive.filter(
    (c) => genreRole(engine.get(c.id)!) === "focused_research",
  );
  const collections = positive.filter(
    (c) => genreRole(engine.get(c.id)!) === "edited_collection",
  );
  for (const c of positive) {
    const expected = (
      [
        ["genre.journal-article", "journalArticle"],
        ["genre.book-chapter", "bookSection"],
        ["genre.book", "book"],
        ["genre.dissertation-thesis", "thesis"],
        ["genre.conference-paper", "conferencePaper"],
        ["genre.report", "report"],
      ] as const
    ).find(([id]) => engine.specializedId(id) === c.id)?.[1];
    if (expected && metadata.itemType && metadata.itemType !== expected) {
      const issue = `Publication-form conflict: parent item type ${metadata.itemType} does not establish ${c.label}; attachment or container form cannot establish parent form.`;
      c.validationStatus = "withheld";
      c.validationIssues.push(issue);
      if (c.assessment)
        c.assessment = {
          ...c.assessment,
          status: "uncertain",
          rationale: issue,
        };
    }
  }
  const form = publicationForm(metadata, passages);
  const structuralConflicts = positive.filter(
    (c) => c.structuralEvidence?.outcome === "conflicting",
  );
  const incompatible =
    form === "edited_collection"
      ? focused
      : form === "monograph"
        ? collections
        : focused.length && collections.length
          ? [...focused, ...collections]
          : [];
  for (const c of new Set([...incompatible, ...structuralConflicts])) {
    const issue = `Publication-form conflict: ${form}; collection and monograph forms require explicit review.`;
    c.validationStatus = "withheld";
    c.validationIssues.push(issue);
    if (c.assessment)
      c.assessment = { ...c.assessment, status: "uncertain", rationale: issue };
  }
}
