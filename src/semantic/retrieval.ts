import { finishWork } from "../cooperative.ts";
import { personIdentitySearch } from "../classification/identity.ts";
import {
  lexicalEligible,
  semanticAllocation,
  defaultSemanticExpansion,
  type SemanticExpansion,
} from "../classification/admission.ts";
import {
  contextualSemanticEvidence,
  passageQualityProfiles,
  semanticPassageLocations,
  SEMANTIC_RETRIEVAL_FLOOR,
  type SemanticQuality,
  type SemanticEvidence,
} from "./quality.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import type { CandidateRanking } from "../classification/trace.ts";
import {
  explicitResearchArgument,
  type Passage,
} from "../classification/evidence.ts";

export interface SemanticMatch {
  id: string;
  score: number;
  evidence: SemanticEvidence[];
  quality?: SemanticQuality;
}
export type SemanticMatches = Map<string, SemanticMatch>;
const named = new Set(["geography", "institution", "person"]);
export function dot(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length)
    throw new Error("Incompatible vectors cannot be compared.");
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return Math.max(-1, Math.min(1, sum));
}
export function rankSemantic(
  ids: readonly string[],
  termVectors: readonly number[][],
  passages: readonly Passage[],
  vectors: readonly number[][],
): SemanticMatches {
  return finishWork(rankSemanticWork(ids, termVectors, passages, vectors));
}

export function* rankSemanticWork(
  ids: readonly string[],
  termVectors: readonly number[][],
  passages: readonly Passage[],
  vectors: readonly number[][],
): Generator<void, SemanticMatches> {
  if (ids.length !== termVectors.length || passages.length !== vectors.length)
    throw new Error("Semantic index cardinality mismatch.");
  const profiles = passageQualityProfiles(passages);
  const byId = semanticPassageLocations(passages);
  const duplicateRefs = byId.size !== passages.length;
  const matches: SemanticMatches = new Map();
  for (const [i, id] of ids.entries()) {
    yield;
    const evidence: SemanticEvidence[] = [];
    let peak = -1;
    for (let j = 0; j < passages.length; j++) {
      if (j % 32 === 0) yield;
      const score = dot(termVectors[i]!, vectors[j]!);
      if (score > peak) peak = score;
      if (score >= SEMANTIC_RETRIEVAL_FLOOR)
        evidence.push({ ref: passages[j]!.id, score });
    }
    // For duplicate refs preserve the original order entering the quality
    // check, which keeps the last occurrence of each qualifying reference.
    if (duplicateRefs)
      evidence.sort((a, b) => b.score - a.score || a.ref.localeCompare(b.ref));
    const contextual = contextualSemanticEvidence(
      evidence,
      passages,
      profiles,
      byId,
    );
    matches.set(id, { id, score: peak, ...contextual });
  }
  return matches;
}
/** RRF remains a ranking signal; admission is the protected lexical baseline
 * UNION an independent semantic expansion. Fused rank never defines a quota. */
export function fuseRankings(
  engine: VocabularyEngine,
  lexical: CandidateRanking[],
  semantic: SemanticMatches,
  passages: readonly Passage[],
  options: {
    thorough?: boolean;
    deterministicIds?: readonly string[];
    expansion?: SemanticExpansion;
  } = {},
): CandidateRanking[] {
  return finishWork(
    fuseRankingsWork(engine, lexical, semantic, passages, options),
  );
}

export function* fuseRankingsWork(
  engine: VocabularyEngine,
  lexical: CandidateRanking[],
  semantic: SemanticMatches,
  passages: readonly Passage[],
  options: Parameters<typeof fuseRankings>[4] = {},
): Generator<void, CandidateRanking[]> {
  const identity = new Map<string, Set<string>>();
  const collect = (id: string, refs: readonly string[]) => {
    let current = identity.get(id);
    if (!current) identity.set(id, (current = new Set()));
    for (const ref of refs) current.add(ref);
  };
  for (const p of passages) {
    if (!["title", "abstract", "body"].includes(p.kind)) continue;
    yield;
    for (const s of engine.retrieval.matchText(p.text))
      for (const id of s.candidateTermIds) collect(id, [p.id]);
  }
  const people = engine.facet("person");
  const personRefs = people.length
    ? personIdentitySearch(engine, passages)
    : undefined;
  for (const term of people) {
    yield;
    const refs = personRefs!(term.id);
    if (refs.length) collect(term.id, refs);
  }
  // Assess test/injected results as well as normal service results. No lexical
  // expression is required for conceptual semantic eligibility.
  const matches: SemanticMatch[] = [];
  let profiles, byId;
  for (const m of semantic.values()) {
    yield;
    if (m.quality) matches.push(m);
    else {
      profiles ??= passageQualityProfiles(passages);
      byId ??= semanticPassageLocations(passages);
      matches.push({
        ...m,
        ...contextualSemanticEvidence(m.evidence, passages, profiles, byId),
      });
    }
  }
  return engine.vocabulary.facets.map((facet) => {
    const lex = (
      lexical.find((f) => f.facet === facet.id)?.candidates ?? []
    ).filter((c) => engine.get(c.id)?.facet === facet.id);
    const baseline = new Set(
      lex
        .filter((c) =>
          lexicalEligible(
            facet.id,
            c,
            !!options.thorough,
            options.deterministicIds,
          ),
        )
        .map((c) => c.id),
    );
    const raw = matches
      .filter((m) => engine.get(m.id)?.facet === facet.id)
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    const quality = raw
      .filter(
        (m) =>
          facet.id !== "chronology" &&
          (!named.has(facet.id) || identity.has(m.id)) &&
          m.quality?.eligible,
      )
      .sort(
        (a, b) =>
          b.quality!.score - a.quality!.score ||
          b.score - a.score ||
          a.id.localeCompare(b.id),
      );
    const allowance = semanticAllocation(
      facet.id,
      options.expansion ?? defaultSemanticExpansion,
    );
    const expansion = new Set(
      quality
        .filter((m) => !baseline.has(m.id))
        .slice(0, allowance)
        .map((m) => m.id),
    );
    // Baseline terms also selected by a standalone semantic allowance are "both",
    // but never consume one of the independent additional-candidate slots.
    const both = new Set(
      quality
        .slice(0, allowance)
        .filter((m) => baseline.has(m.id))
        .map((m) => m.id),
    );
    const nominees =
      facet.id === "chronology" ? [] : raw.slice(0, Math.max(8, allowance));
    const overflow = quality
      .filter((m) => !baseline.has(m.id))
      .slice(allowance, allowance + 1);
    const ids = [
      ...new Set([
        ...lex.map((c) => c.id),
        ...nominees.map((m) => m.id),
        ...expansion,
        ...overflow.map((m) => m.id),
      ]),
    ];
    const candidates = ids
      .map((id) => {
        const l = lex.find((c) => c.id === id),
          ri = raw.findIndex((m) => m.id === id),
          qi = quality.findIndex((m) => m.id === id),
          m = raw[ri];
        const supported = qi >= 0,
          selected = expansion.has(id) || both.has(id);
        const exclusion =
          facet.id === "chronology"
            ? "Semantic calendar admission is prohibited"
            : named.has(facet.id) && !identity.has(id)
              ? "No approved literal named-identity evidence"
              : !m
                ? "No semantic evidence retrieved"
                : !m.quality?.eligible
                  ? (m.quality?.reason ??
                    "Insufficient contextual semantic evidence")
                  : "Additional semantic allocation exhausted or disabled";
        return {
          id,
          rank: 0,
          score: (l ? 1 / (60 + l.rank) : 0) + (m ? 1 / (61 + ri) : 0),
          priority: l?.priority ?? false,
          lexicalRank: l?.rank,
          lexicalScore: l?.score ?? null,
          lexicalBaselineAdmission: baseline.has(id),
          semanticRank: m ? ri + 1 : undefined,
          semanticScore: m?.score,
          semanticQualityRank: supported ? qi + 1 : undefined,
          semanticQuality: m?.quality,
          semanticDiscovered: !l && !!m,
          semanticQualified: supported,
          semanticAdmission: selected,
          semanticExpansion: expansion.has(id),
          semanticExclusionReason: selected ? undefined : exclusion,
          evidenceRefs: l?.evidenceRefs ?? [],
          chapterEvidenceRef: l?.chapterEvidenceRef,
          semanticEvidence: supported ? m!.evidence : [],
          ...(named.has(facet.id) && supported
            ? { identityEvidenceRefs: [...(identity.get(id) ?? [])] }
            : {}),
          signals: [
            ...(l?.signals ?? []),
            ...(m
              ? [
                  {
                    source: "semantic passage similarity",
                    score: m.score,
                    boost: 0,
                  },
                ]
              : []),
          ],
        };
      })
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    return {
      facet: facet.id,
      candidates: candidates.map((c, i) => ({ ...c, rank: i + 1 })),
    };
  });
}
export function fuseEvidence(
  lexical: readonly Passage[],
  semantic: readonly { ref: string; score: number }[],
  passages: readonly Passage[],
  byId?: ReadonlyMap<string, Passage>,
): Passage[] {
  const lexicalRanks = new Map<string, number>();
  lexical.forEach((p, i) => {
    if (!lexicalRanks.has(p.id)) lexicalRanks.set(p.id, i);
  });
  const semanticRanks = new Map<string, number>();
  semantic.forEach(({ ref, score }, i) => {
    if (score >= SEMANTIC_RETRIEVAL_FLOOR && !semanticRanks.has(ref))
      semanticRanks.set(ref, i);
  });
  const refs = new Set([...lexicalRanks.keys(), ...semanticRanks.keys()]);
  return [...refs]
    .map((ref) => {
      const li = lexicalRanks.get(ref),
        si = semanticRanks.get(ref),
        p = byId ? byId.get(ref)! : passages.find((p) => p.id === ref)!;
      return {
        p,
        score:
          (li !== undefined ? 1 / (61 + li) : 0) +
          (si !== undefined ? 1 / (61 + si) : 0) +
          (p && (p.researchScope || explicitResearchArgument(p.text))
            ? 0.002
            : 0),
      };
    })
    .filter((r) => !!r.p)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.p);
}
