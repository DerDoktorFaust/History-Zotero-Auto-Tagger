import {
  temporalClaimIssue,
  substantiveTemporalRole,
  temporalEvidenceEligible,
} from "./temporal-scope.ts";
import { record } from "../llm/client.ts";
import { corroboratePerson, personIdentitySearch } from "./identity.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import { createInventory, type CandidateRecord } from "./adjudication.ts";
import { principalPassage, type Passage } from "./evidence.ts";
import { researchPurpose, editorialEvidence } from "./genre.ts";
import type { PublicationMetadata } from "./evidence.ts";
import type { Analysis } from "./responses.ts";

/** Admission is permission to ask, never permission to assign. Reuse the
 * protected lexical route before adaptive quotas, under unchanged request limits. */
export function protectEssentialCandidates(
  engine: VocabularyEngine,
  inventory: CandidateRecord[],
  metadata: PublicationMetadata,
  passages: readonly Passage[],
  analysis: Analysis,
  periodHints: readonly { id: string; reason: string; refs: string[] }[] = [],
) {
  const primary = passages.filter(
    (p) => principalPassage(p) && p.source?.retrievalEligible !== false,
  );
  const scopePriority = new Map(
    primary.map((p) => [
      p.id,
      p.kind === "title" ? 0 : p.kind === "abstract" ? 1 : 2,
    ]),
  );
  const subjectRequired = new Map<string, readonly string[]>();
  const protect = (
    id: string,
    reason: string,
    refs: string[],
    required = 1,
  ) => {
    const term = engine.get(id);
    if (!term || term.facet === "chronology") return;
    let c = inventory.find((c) => c.id === id);
    if (c?.adjudicationStatus === "deterministic") return;
    if (!c) {
      c = createInventory(
        engine,
        [
          {
            facet: term.facet,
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
    const previous = c.protectedAdmission;
    c.protectedAdmission = {
      reasons: [...new Set([...(previous?.reasons ?? []), reason])],
      evidenceRefs: [...new Set([...(previous?.evidenceRefs ?? []), ...refs])],
    };
    c.priority = true;
    c.admitted = true;
    c.lexicalBaselineAdmission = true;
    c.semanticExpansion = false;
    c.admissionRoute = c.semanticAdmission ? "both" : "lexical";
    c.admissionReason = `Protected essential candidate: ${c.protectedAdmission.reasons.join("; ")}`;
    c.adjudicationStatus = "not_offered";
    const subject = term.facet === "subject";
    const leading = subject
      ? [...c.protectedAdmission.evidenceRefs]
          .sort(
            (a, b) => (scopePriority.get(a) ?? 3) - (scopePriority.get(b) ?? 3),
          )
          .slice(0, 2)
      : refs;
    if (subject && !subjectRequired.has(id))
      subjectRequired.set(id, c.requiredEvidenceRefs ?? []);
    const priorRequired =
      subjectRequired.get(id) ?? c.requiredEvidenceRefs ?? [];
    c.evidenceRefs = [...new Set([...leading, ...c.evidenceRefs, ...refs])];
    c.requiredEvidenceRefs = [
      ...new Set([
        ...leading.slice(0, subject ? 2 : required),
        ...priorRequired,
      ]),
    ];
    c.signals.push({ source: reason, score: 1, boost: 0 });
  };
  for (const hint of periodHints) protect(hint.id, hint.reason, hint.refs, 2);
  for (const p of primary) {
    const scope = p.kind === "title" || p.kind === "abstract";
    if (!scope && !researchPurpose(p)) continue;
    // A cue elsewhere in a passage cannot elevate an incidental named entity.
    const texts = scope
      ? [p.text]
      : p.text
          .split(/(?<=[.!?])\s+/u)
          .filter((text) =>
            researchPurpose({ ...p, researchScope: false, text }),
          );
    for (const text of texts)
      for (const hit of engine.retrieval.matchText(text)) {
        if (hit.candidateTermIds.length !== 1) continue;
        protect(
          hit.candidateTermIds[0]!,
          `Approved label/synonym in primary ${scope ? p.kind : "research framing"}`,
          [p.id],
        );
      }
  }
  // Strong structural scope contexts protect named periods, never assign them
  // by date overlap. Period nominations still need ordinary expected-ID review.
  for (const p of primary.filter(
    (p) =>
      temporalEvidenceEligible(p) &&
      (p.kind === "contents" || (p.kind === "body" && p.strategic)),
  ))
    for (const hit of engine.retrieval.matchText(p.text))
      if (
        hit.candidateTermIds.length === 1 &&
        engine.get(hit.candidateTermIds[0]!)?.facet === "period"
      )
        protect(
          hit.candidateTermIds[0]!,
          "Explicit named historical period in primary scope/section context",
          [p.id],
        );
  for (const value of analysis.subjectRanges ?? []) {
    const r = record(value);
    if (
      !r ||
      temporalClaimIssue(r) ||
      !substantiveTemporalRole(r.role) ||
      r.scopeCertainty === "uncertain" ||
      !Array.isArray(r.namedPeriodIds)
    )
      continue;
    for (const id of r.namedPeriodIds) {
      if (typeof id !== "string" || engine.get(id)?.facet !== "period")
        continue;
      const refs = primary.filter(
        (p) =>
          temporalEvidenceEligible(p) &&
          (r.evidence as string[]).includes(p.id) &&
          engine.retrieval
            .matchText(p.text)
            .some(
              (h) =>
                h.candidateTermIds.length === 1 && h.candidateTermIds[0] === id,
            ),
      );
      if (refs.length)
        protect(
          id,
          "Source-grounded named period nominated by temporal scope analysis",
          refs.map((p) => p.id),
        );
    }
  }
  // A title may use a surname that is not an approved standalone alias.
  // Resolve it only against an independently verified full publication identity.
  const people = engine.facet("person");
  const personRefs = people.length
    ? personIdentitySearch(engine, primary)
    : undefined;
  for (const term of people) {
    const identity = personRefs!(term.id);
    if (!identity.length) continue;
    for (const p of primary.filter(
      (p) => p.kind === "title" || p.kind === "abstract",
    ))
      if (corroboratePerson(engine, term.id, [p.id], primary).valid)
        protect(
          term.id,
          "Primary title/abstract identity corroborated by full name",
          [p.id, ...identity],
        );
  }
  // An explicitly nominated parent concept may be corroborated by an approved
  // descendant in its cited research frame. Ask both in the essential tier so
  // early inheritance does not suppress its independent direct-significance judgment.
  const corroborates = (
    id: string,
    target: string,
    seen = new Set<string>(),
  ): boolean => {
    if (id === target) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    const t = engine.get(id);
    return (
      !!t &&
      [...t.broader, ...t.implies].some((parent) =>
        corroborates(parent, target, seen),
      )
    );
  };
  for (const concept of analysis.concepts.filter((c) => !c.uncertain)) {
    const term = engine.lookup(concept.concept);
    if (!term || term.facet !== concept.facet) continue;
    const refs = primary.filter(
      (p) =>
        concept.evidence?.includes(p.id) &&
        (p.kind === "abstract" || researchPurpose(p)) &&
        engine.retrieval
          .matchText(p.text)
          .some(
            (h) =>
              h.candidateTermIds.length === 1 &&
              corroborates(h.candidateTermIds[0]!, term.id),
          ),
    );
    if (refs.length)
      protect(
        term.id,
        "Document-corroborated principal subject analysis",
        refs.map((p) => p.id),
      );
  }
  if (metadata.itemType === "book" && editorialEvidence(primary).length)
    for (const c of inventory.filter(
      (c) => c.genreGuidance?.role === "edited_collection",
    ))
      protect(
        c.id,
        "Explicit primary-publication editorial evidence (form hypothesis)",
        c.genreGuidance!.evidenceRefs,
      );
}
