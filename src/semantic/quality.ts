import {
  explicitResearchArgument,
  normalizeQuote,
  type Passage,
} from "../classification/evidence.ts";

/** Retain the existing Phase 5D retrieval floor, not an assignment threshold.
 * Quality gates use source context rather than another universal cosine cut. */
export const SEMANTIC_RETRIEVAL_FLOOR = 0.3;
export interface SemanticEvidence {
  ref: string;
  score: number;
  contextRefs?: string[];
}
export interface SemanticQuality {
  eligible: boolean;
  reason: string;
  score: number;
  supportRefs: string[];
  requiredRefs: string[];
  contextRefs: string[];
  fragmentRefs: string[];
}
interface Profile {
  substantive: boolean;
  scope: boolean;
  signature: string;
  group?: string;
}
export function passageQualityProfiles(
  passages: readonly Passage[],
): Map<string, Profile> {
  return new Map(
    passages.map((p) => {
      const text = normalizeQuote(p.text);
      let letters = 0;
      const letter = /\p{L}/gu;
      while (letters < 70 && letter.test(text)) letters++;
      const eligible =
        p.source?.retrievalEligible !== false &&
        ["body", "title", "abstract"].includes(p.kind);
      const substantive = eligible && text.length >= 120 && letters >= 70;
      const explicit =
        eligible &&
        text.length >= 60 &&
        letters >= 35 &&
        (p.source?.independenceKey
          ? p.source.parentScope
          : p.researchScope || explicitResearchArgument(text));
      const scope =
        !!explicit ||
        (p.kind === "abstract" && substantive) ||
        (p.kind === "title" && text.length >= 80 && letters >= 45);
      return [
        p.id,
        {
          substantive: substantive || scope,
          scope,
          signature: text.toLocaleLowerCase(),
          ...(p.source?.independenceKey
            ? { group: p.source.independenceKey }
            : {}),
        },
      ];
    }),
  );
}
export function semanticPassageLocations(passages: readonly Passage[]) {
  return new Map(passages.map((p, i) => [p.id, { p, i }]));
}

export function contextualSemanticEvidence(
  raw: readonly SemanticEvidence[],
  passages: readonly Passage[],
  profiles = passageQualityProfiles(passages),
  byId = semanticPassageLocations(passages),
): { quality: SemanticQuality; evidence: SemanticEvidence[] } {
  const ranked = [
    ...new Map(
      raw
        .filter(
          (e) =>
            Number.isFinite(e.score) &&
            e.score >= SEMANTIC_RETRIEVAL_FLOOR &&
            byId.has(e.ref),
        )
        .map((e) => [e.ref, e]),
    ).values(),
  ].sort((a, b) => b.score - a.score || a.ref.localeCompare(b.ref));
  const strong = ranked.filter((e) => profiles.get(e.ref)?.substantive);
  // Repeated headers/identical quotations do not create independent support.
  const signatures = new Set<string>(),
    groups = new Set<string>();
  const framedGroups = new Set(
    strong.flatMap((e) => {
      const profile = profiles.get(e.ref)!;
      return profile.group && profile.scope ? [profile.group] : [];
    }),
  );
  const support = strong.filter((e) => {
    const profile = profiles.get(e.ref)!;
    if (profile.group && framedGroups.has(profile.group) && !profile.scope)
      return false;
    if (
      signatures.has(profile.signature) ||
      (profile.group && groups.has(profile.group))
    )
      return false;
    signatures.add(profile.signature);
    if (profile.group) groups.add(profile.group);
    return true;
  });
  const scope = support.find((e) => profiles.get(e.ref)?.scope);
  const fragments = ranked.filter((e) => !profiles.get(e.ref)?.substantive);
  const strongRefs = new Set(strong.map((e) => e.ref));
  const contextual = fragments.flatMap((e) => {
    const { p, i } = byId.get(e.ref)!;
    if (p.kind !== "body" || !p.section) return [];
    const context = [passages[i - 1], passages[i + 1]].filter(
      (q): q is Passage =>
        !!q &&
        q.kind === "body" &&
        q.section === p.section &&
        strongRefs.has(q.id),
    );
    return context.length
      ? [{ ...e, contextRefs: context.map((q) => q.id) }]
      : [];
  });
  // A metaphor/fragment peak needs substantial retention in surrounding prose.
  // This is relative to that candidate's own peak, not a new global cosine
  // cutoff. An explicit research/argument statement remains sufficient alone.
  const fragmentPeak = ranked[0] && !profiles.get(ranked[0].ref)?.substantive;
  const contextRetained =
    !fragmentPeak ||
    !!scope ||
    (support[0]?.score ?? 0) >= ranked[0]!.score * 0.75;
  const eligible = (!!scope || support.length >= 2) && contextRetained;
  // The fragment's high score never sets the contextual candidate score.
  const score = support[0]
    ? support[0].score +
      (scope ? 0.03 : 0) +
      0.02 * Math.min(2, Math.max(0, support.length - 1))
    : 0;
  const primary = scope ? [support[0]!, scope] : support.slice(0, 2);
  const evidence = [
    ...new Map(
      [...primary, ...strong, ...contextual].map((e) => [e.ref, e]),
    ).values(),
  ].slice(0, 8);
  const contextRefs = [
    ...new Set(evidence.flatMap((e) => e.contextRefs ?? [])),
  ];
  const requiredRefs = [
    ...new Set([
      ...(scope
        ? [support[0]!.ref, scope.ref]
        : support.slice(0, 2).map((e) => e.ref)),
      ...contextRefs,
    ]),
  ];
  return {
    quality: {
      eligible,
      score,
      reason: !contextRetained
        ? "Fragment similarity is not retained in substantive context"
        : scope
          ? "Explicit authorial argument or substantive publication scope"
          : support.length >= 2
            ? "Corroborated substantive semantic passages"
            : support.length
              ? "Only one substantive match without an explicit research frame"
              : "Only short, fragmentary or unsupported semantic matches",
      supportRefs: support.map((e) => e.ref),
      requiredRefs,
      contextRefs,
      fragmentRefs: fragments.map((e) => e.ref),
    },
    evidence,
  };
}
