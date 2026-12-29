import type { VocabularyEngine } from "../vocabulary/engine.ts";
import { createInventory, type CandidateRecord } from "./adjudication.ts";
import {
  principalPassage,
  type Passage,
  type PublicationMetadata,
} from "./evidence.ts";

export interface StructuralEvidence {
  category:
    | "bibliographic_form"
    | "scholarly_structure"
    | "intellectual_character";
  outcome: "deterministic" | "protected" | "conflicting";
  reason: string;
  evidenceRefs: string[];
  sources: { ref: string; relationship: string; attachment?: string }[];
}

/** Recognize the parent work only. Pattern hits nominate candidates; only explicit
 * self-description plus corroboration can establish a structural assignment. */
export function recognizePublicationTypes(
  engine: VocabularyEngine,
  inventory: CandidateRecord[],
  metadata: PublicationMetadata,
  passages: readonly Passage[],
) {
  const primary = passages.filter(
    (p) =>
      principalPassage(p) &&
      p.source?.retrievalEligible !== false &&
      !p.source?.parentScope &&
      (!p.source || p.source.attribution === "parent_publication"),
  );
  const front = primary.filter(
    (p) =>
      ["title", "abstract", "contents"].includes(p.kind) ||
      p.publicationForm ||
      p.strategic,
  );
  const find = (re: RegExp) => front.filter((p) => re.test(p.text));
  const secondary = passages.filter(
    (p) =>
      !principalPassage(p) &&
      p.source?.retrievalEligible &&
      p.source.attribution === "parent_publication",
  );
  const reported = (re: RegExp) =>
    secondary.filter(
      (p) =>
        /\b(?:the (?:book|work|volume)|reviewed (?:book|work|volume))\b[^.!?]{0,80}\b(?:is|offers|presents|comprises|contains|brings together)\b/iu.test(
          p.text,
        ) && re.test(p.text),
    );
  // Explicit work-directed language prevents a passing reference to another work
  // from being promoted into a deterministic fact about this publication.
  const collection = find(
    /\b(?:(?:this|our|the present) (?:edited )?(?:collection|volume|book) (?:brings together|collects|contains|comprises) (?:scholarly |research )?(?:essays|chapters|contributions) by|edited scholarly collection|sammelband)\b/iu,
  );
  collection.push(
    ...reported(
      /\b(?:edited (?:scholarly )?(?:collection|volume)|essays by|chapters by|multiple contributors)\b/iu,
    ),
  );
  const contributors = find(
    /\b(?:contributors|essays by|chapters by|contributions by|multiple (?:authors|contributors))\b/iu,
  );
  // A work-directed structure statement can occur in an introduction rather
  // than front matter. Keep other body prose/references out of form recognition.
  const structuredChapters = primary.filter((p) =>
    /\bthis (?:volume|collection|book) is structured around chapters (?:that|which) (?:examine|investigate|analyse|analyze|explore)\b/iu.test(
      p.text,
    ),
  );
  collection.push(...structuredChapters);
  contributors.push(
    ...primary.filter((p) =>
      /\b(?:editors and authors|authors and editors) of this (?:volume|collection)\b/iu.test(
        p.text,
      ),
    ),
  );
  const editorial = find(
    /\b(?:edited by|herausgegeben von|sous la direction de)\s+\p{L}/iu,
  );
  const edition = find(
    /\b(?:this|our|the present) (?:critical |documentary )?edition (?:of|presents|publishes)|\b(?:edited and contextualized|critically edited) (?:historical |primary )?(?:documents|letters|diaries|sources)\b/iu,
  );
  const monograph = find(
    /\b(?:this|our|the present) (?:scholarly |coauthored |co-authored |multi-author )?monograph\b/iu,
  );
  monograph.push(...reported(/\bmonograph\b/iu));
  const research = find(
    /\b(?:this|our|the present) (?:book|study|monograph|work) (?:investigates|examines|analy[sz]es|explores)\b/iu,
  );
  const review = find(
    /\b(?:this|the present) (?:book )?review (?:assesses|evaluates|examines|reviews)|\b(?:review of|buchrezension)\b/iu,
  );
  const editor = metadata.creators.some((c) => /^editor:/iu.test(c));
  const author = metadata.creators.some((c) => /^author:/iu.test(c));
  const nominate = (
    canonicalId: string,
    refs: Passage[],
    category: StructuralEvidence["category"],
    conclusive: boolean,
    conflict = false,
  ) => {
    if (!refs.length) return;
    if (conflict)
      refs = [
        ...refs,
        ...collection,
        ...monograph,
        ...edition,
        ...find(/\b(?:not|neither|this article|this chapter)\b/iu),
      ];
    refs = [...new Map(refs.map((p) => [p.id, p])).values()];
    const id = engine.specializedId(canonicalId);
    if (!id) return;
    const term = engine.get(id);
    if (!term || term.facet !== "genre" || !refs.length) return;
    let c = inventory.find((c) => c.id === id);
    if (!c) {
      c = createInventory(
        engine,
        [
          {
            facet: "genre",
            candidates: [
              {
                id,
                rank: Number.MAX_SAFE_INTEGER,
                score: null,
                priority: true,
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
    const evidenceRefs = [...new Set(refs.map((p) => p.id))];
    // A tentative attachment role can nominate, but never establish, form.
    conclusive &&= !refs.some(
      (p) => p.source?.roleUncertain || !principalPassage(p),
    );
    const outcome = conflict
      ? "conflicting"
      : conclusive
        ? "deterministic"
        : "protected";
    const rule = [
      "genre.journal-article",
      "genre.book-chapter",
      "genre.book",
      "genre.dissertation-thesis",
      "genre.conference-paper",
      "genre.report",
    ].includes(canonicalId)
      ? `Reliable parent bibliographic item type: ${metadata.itemType}`
      : canonicalId === "genre.edited-scholarly-collection"
        ? "Scholarly collection self-description, multiple contributions and editorial corroboration"
        : canonicalId === "genre.specialized-monograph"
          ? "Authored monograph self-description with focused research purpose"
          : canonicalId === "genre.documentary-edition"
            ? "Editorial work on historical documents; distinguish research essays"
            : canonicalId === "genre.book-review"
              ? "Parent review purpose; attachment and container forms excluded"
              : "Interpretive publication character requires independent LLM judgment";
    const reason = `Parent publication ${category}: ${outcome}. ${rule}. ${
      conflict
        ? `Conflicting form cues or bibliographic type (${metadata.itemType}); withhold positive form claims for review`
        : conclusive
          ? "Corroborated explicit parent evidence"
          : "Insufficient corroboration for automatic assignment; focused adjudication required"
    }`;
    c.structuralEvidence = {
      category,
      outcome,
      reason,
      evidenceRefs,
      sources: refs.map((p) => ({
        ref: p.id,
        relationship: p.source
          ? principalPassage(p)
            ? "primary parent text"
            : "secondary report about parent"
          : ["title", "abstract", "item-type"].includes(p.kind) &&
              !p.publicationForm
            ? "parent metadata"
            : "primary parent text",
        ...(p.source ? { attachment: p.source.key } : {}),
      })),
    };
    c.admitted = c.priority = c.lexicalBaselineAdmission = true;
    c.semanticExpansion = false;
    c.admissionRoute = c.semanticAdmission ? "both" : "lexical";
    c.admissionReason = reason;
    c.protectedAdmission = {
      reasons: [...(c.protectedAdmission?.reasons ?? []), reason],
      evidenceRefs,
    };
    c.evidenceRefs = [...new Set([...evidenceRefs, ...c.evidenceRefs])];
    c.requiredEvidenceRefs = evidenceRefs;
    c.adjudicationStatus = "not_offered";
    if (conclusive && !conflict) {
      c.adjudicationStatus = "deterministic";
      c.deterministic = reason;
      c.validationStatus = "accepted";
      c.assessment = {
        termId: id,
        status: "direct",
        rationale: reason,
        evidence: refs.map((p) => `${p.id} (${p.location}): ${p.text}`),
      };
    }
  };
  const metadataForm =
    metadata.itemType === "journalArticle"
      ? "genre.journal-article"
      : metadata.itemType === "bookSection"
        ? "genre.book-chapter"
        : metadata.itemType === "book"
          ? "genre.book"
          : metadata.itemType === "thesis"
            ? "genre.dissertation-thesis"
            : metadata.itemType === "conferencePaper"
              ? "genre.conference-paper"
              : metadata.itemType === "report"
                ? "genre.report"
                : undefined;
  if (metadataForm)
    nominate(
      metadataForm,
      passages.filter(
        (p) =>
          p.kind === "item-type" &&
          !p.source &&
          !p.publicationForm &&
          p.text === metadata.itemType,
      ),
      "bibliographic_form",
      true,
    );
  const book = metadata.itemType === "book";
  const childFrame =
    find(
      /\b(?:this|our|the present) (?:article|chapter) (?:examines|investigates|argues|explores)\b/iu,
    ).length > 0;
  const negatedForm =
    find(
      /\b(?:not|neither)\b[^.!?]{0,40}\b(?:monograph|edited (?:scholarly )?(?:collection|volume))\b/iu,
    ).length > 0;
  const collectionConflict =
    !!edition.length ||
    !!monograph.length ||
    !book ||
    childFrame ||
    negatedForm;
  nominate(
    "genre.edited-scholarly-collection",
    [...collection, ...contributors, ...editorial],
    "scholarly_structure",
    book &&
      (structuredChapters.length > 0 ||
        collection.some((p) =>
          /\b(?:this|our|the present)\b[^.!?]{0,100}\b(?:scholarly|research)\b/iu.test(
            p.text,
          ),
        )) &&
      !!contributors.length &&
      (editor || !!editorial.length),
    collectionConflict,
  );
  nominate(
    "genre.documentary-edition",
    edition,
    "scholarly_structure",
    false,
    !!collection.length,
  );
  nominate(
    "genre.specialized-monograph",
    [
      ...monograph,
      ...(book && author && !collection.length && !edition.length
        ? research
        : []),
    ],
    "scholarly_structure",
    book &&
      author &&
      !!monograph.length &&
      !!research.length &&
      !editor &&
      front.some((p) =>
        /\b(?:bounded|focused|specific|research problem|research question)\b/iu.test(
          p.text,
        ),
      ),
    !!collection.length ||
      !!edition.length ||
      !book ||
      childFrame ||
      negatedForm,
  );
  // Review needs an actual evaluative purpose; journalArticle alone proves none.
  nominate(
    "genre.book-review",
    review,
    "bibliographic_form",
    false,
    book && (!!monograph.length || !!collection.length),
  );
  for (const [id, re] of [
    [
      "genre.biography",
      /\b(?:biography|reconstructs? and interprets? .{0,60}life)\b/iu,
    ],
    [
      "genre.synthetic-history",
      /\b(?:integrative synthesis|synthesi[sz]es .{0,60}(?:research|scholarship)|synthetic history)\b/iu,
    ],
    [
      "genre.historiographical-intervention",
      /\b(?:challenges? .{0,60}interpretation|reframes? .{0,60}debate|historiographical intervention)\b/iu,
    ],
    [
      "genre.state-of-the-field",
      /\b(?:state of the field|current scholarly debates|research gaps)\b/iu,
    ],
  ] as const)
    nominate(id, find(re), "intellectual_character", false);
}
