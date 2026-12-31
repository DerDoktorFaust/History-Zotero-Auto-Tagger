import { personIdentityRefs } from "../classification/identity.ts";
import {
  lexicalEligible,
  semanticAllocation,
  defaultSemanticExpansion,
  type SemanticExpansion,
} from "../classification/admission.ts";
import {
  contextualSemanticEvidence,
  passageQualityProfiles,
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
  return Math.max(
    -1,
    Math.min(
      1,
      a.reduce((s, x, i) => s + x * b[i]!, 0),
    ),
  );
}
export function rankSemantic(
  ids: readonly string[],
  termVectors: readonly number[][],
  passages: readonly Passage[],
  vectors: readonly number[][],
): SemanticMatches {
  if (ids.length !== termVectors.length || passages.length !== vectors.length)
    throw new Error("Semantic index cardinality mismatch.");
  const profiles = passageQualityProfiles(passages);
  return new Map(
    ids.map((id, i) => {
      const evidence = passages
        .map((p, j) => ({
          ref: p.id,
          score: dot(termVectors[i]!, vectors[j]!),
        }))
        .sort((a, b) => b.score - a.score || a.ref.localeCompare(b.ref));
      const contextual = contextualSemanticEvidence(
        evidence,
        passages,
        profiles,
      );
      return [id, { id, score: evidence[0]?.score ?? -1, ...contextual }];
    }),
  );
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
  const identity = new Map<string, string[]>(),
    profiles = passageQualityProfiles(passages);
  for (const p of passages.filter((p) =>
    ["title", "abstract", "body"].includes(p.kind),
  ))
    for (const s of engine.retrieval.matchText(p.text))
      for (const id of s.candidateTermIds)
        identity.set(id, [...new Set([...(identity.get(id) ?? []), p.id])]);
  for (const term of engine.facet("person")) {
    const refs = personIdentityRefs(engine, term.id, passages);
    if (refs.length)
      identity.set(term.id, [
        ...new Set([...(identity.get(term.id) ?? []), ...refs]),
      ]);
  }
  // Assess test/injected results as well as normal service results. No lexical
  // expression is required for conceptual semantic eligibility.
  const matches = [...semantic.values()].map((m) =>
    m.quality
      ? m
      : { ...m, ...contextualSemanticEvidence(m.evidence, passages, profiles) },
  );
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
            ? { identityEvidenceRefs: identity.get(id) ?? [] }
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
): Passage[] {
  const refs = [
    ...new Set([
      ...lexical.map((p) => p.id),
      ...semantic
        .filter((s) => s.score >= SEMANTIC_RETRIEVAL_FLOOR)
        .map((s) => s.ref),
    ]),
  ];
  return refs
    .map((ref) => {
      const li = lexical.findIndex((p) => p.id === ref),
        si = semantic.findIndex(
          (p) => p.ref === ref && p.score >= SEMANTIC_RETRIEVAL_FLOOR,
        ),
        p = passages.find((p) => p.id === ref)!;
      return {
        p,
        score:
          (li >= 0 ? 1 / (61 + li) : 0) +
          (si >= 0 ? 1 / (61 + si) : 0) +
          (p && (p.researchScope || explicitResearchArgument(p.text))
            ? 0.002
            : 0),
      };
    })
    .filter((r) => !!r.p)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.p);
}
