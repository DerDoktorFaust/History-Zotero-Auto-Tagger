import { finishWork } from "../cooperative.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import type { CandidateRecord } from "./adjudication.ts";
import type { Analysis } from "./responses.ts";
import { researchPurpose } from "./genre.ts";
import type { Passage, PublicationMetadata } from "./evidence.ts";
import { PREF_PREFIX, type Preferences } from "../llm/settings.ts";
export interface AdmissionLimits {
  maxCandidates: number;
  maxAdditional: number;
  perDimension: number;
}
export const defaultAdmissionLimits: Readonly<AdmissionLimits> = Object.freeze({
  maxCandidates: 160,
  maxAdditional: 32,
  perDimension: 8,
});
export const ADMISSION_KEY = PREF_PREFIX + "admissionLimits";
export function validateAdmissionLimits(raw: AdmissionLimits): AdmissionLimits {
  const limits = { ...raw };
  for (const [key, min, max] of [
    ["maxCandidates", 32, 512],
    ["maxAdditional", 0, 128],
    ["perDimension", 0, 32],
  ] as const)
    if (
      !Number.isSafeInteger(limits[key]) ||
      limits[key] < min ||
      limits[key] > max
    )
      throw Error("Invalid adaptive candidate budget.");
  return {
    maxCandidates: limits.maxCandidates,
    maxAdditional: limits.maxAdditional,
    perDimension: limits.perDimension,
  };
}
export function readAdmissionLimits(prefs: Preferences): AdmissionLimits {
  const raw = prefs.get(ADMISSION_KEY, true);
  if (raw === undefined || raw === null || raw === "")
    return { ...defaultAdmissionLimits };
  return validateAdmissionLimits(JSON.parse(String(raw)));
}
export function adaptiveAdmission(
  engine: VocabularyEngine,
  inventory: CandidateRecord[],
  metadata: PublicationMetadata,
  passages: readonly Passage[],
  analysis: Analysis,
  rawLimits: AdmissionLimits = defaultAdmissionLimits,
) {
  return finishWork(
    adaptiveAdmissionWork(
      engine,
      inventory,
      metadata,
      passages,
      analysis,
      rawLimits,
    ),
  );
}

export function* adaptiveAdmissionWork(
  engine: VocabularyEngine,
  inventory: CandidateRecord[],
  metadata: PublicationMetadata,
  passages: readonly Passage[],
  analysis: Analysis,
  rawLimits: AdmissionLimits = defaultAdmissionLimits,
) {
  const limits = validateAdmissionLimits(rawLimits),
    byId = new Map(passages.map((p) => [p.id, p]));
  const literal = new Map<string, Passage[]>();
  for (const p of passages) {
    if (!["title", "abstract", "contents", "body"].includes(p.kind)) continue;
    yield;
    for (const hit of engine.retrieval.matchText(p.text))
      for (const id of hit.candidateTermIds) {
        let rows = literal.get(id);
        if (!rows) literal.set(id, (rows = []));
        rows.push(p);
      }
  }
  const protectedCount = inventory.filter((c) => c.admitted).length;
  const capacity = Math.min(
    limits.maxAdditional,
    Math.max(0, limits.maxCandidates - protectedCount),
  );
  const queues = new Map<string, CandidateRecord[]>();
  for (const c of inventory) {
    yield;
    if (c.admitted) {
      c.adaptive = {
        eligible: false,
        admitted: false,
        score: 0,
        evidenceRefs: [],
        reason:
          "Existing lexical/semantic/deterministic admission protected; no adaptive slot consumed",
      };
      continue;
    }
    if (c.dimension === "chronology") {
      c.adaptive = {
        eligible: false,
        admitted: false,
        score: 0,
        evidenceRefs: [],
        reason:
          "Calendar admission requires verified temporal scope, not adaptive lexical evidence",
      };
      continue;
    }
    const hits = [
      ...new Map((literal.get(c.id) ?? []).map((p) => [p.id, p])).values(),
    ].filter(
      (p) =>
        !/(?:^|[.!?])\s*(?:background|incidental|bibliograph\w*|references|published)\b/iu.test(
          p.text,
        ),
    );
    const title = hits.find((p) => p.kind === "title"),
      abstract = hits.find((p) => p.kind === "abstract"),
      contents = hits.find((p) => p.kind === "contents");
    const seen = new Set<string>();
    const body = hits.filter(
      (p) =>
        p.kind === "body" &&
        p.text.length >= 120 &&
        !seen.has(p.text.normalize("NFKC").toLowerCase()) &&
        !!seen.add(p.text.normalize("NFKC").toLowerCase()),
    );
    // Bind the term to the framing sentence; a scope cue elsewhere in a
    // passage must not elevate a contextual place/person.
    const scoped = body.filter((p) =>
        p.text
          .split(/(?<=[.!?])\s+/u)
          .some(
            (text) =>
              researchPurpose({ ...p, researchScope: false, text }) &&
              engine.retrieval
                .matchText(text)
                .some((hit) => hit.candidateTermIds.includes(c.id)),
          ),
      ),
      sections = new Set(
        body.map((p) => p.source?.independenceKey ?? p.section ?? p.id),
      );
    const principal = analysis.concepts
      .filter(
        (a) =>
          !a.uncertain &&
          a.facet === c.dimension &&
          (engine.lookup(a.concept)?.id === c.id ||
            engine
              .contextualLookup(a.concept)
              ?.candidate_term_ids.includes(c.id)),
      )
      .flatMap((a) => a.evidence ?? [])
      .map((ref) => byId.get(ref))
      .filter(
        (p): p is Passage =>
          !!p &&
          ["title", "abstract", "contents", "body"].includes(p.kind) &&
          p.text.length >= 100,
      );
    const diverse =
      body.length >= (metadata.itemType === "book" ? 3 : 4) &&
      sections.size >= (metadata.itemType === "book" ? 2 : 3);
    const genre =
      !!c.genreGuidance &&
      c.genreGuidance.evidenceRefs.some(
        (ref) => byId.get(ref)?.kind !== "item-type",
      );
    const eligible =
      !!title ||
      !!abstract ||
      !!contents ||
      !!principal.length ||
      !!scoped.length ||
      diverse ||
      genre;
    const refs = [
      ...new Set(
        [
          title?.id,
          abstract?.id,
          contents?.id,
          ...principal.map((p) => p.id),
          ...scoped.map((p) => p.id),
          ...(c.genreGuidance?.evidenceRefs ?? []),
          ...body.map((p) => p.id),
        ].filter((r): r is string => !!r),
      ),
    ].slice(0, 5);
    // Scope-bearing signals dominate bounded coverage and corroboration.
    // Repeated occurrences and similarity never accumulate ranking points.
    const signals = new Set(c.signals.map((s) => s.source));
    const corroboration =
      Number(signals.size > 1) + Number(!!c.semanticEvidence?.length);
    const score =
      (principal.length ? 64 : 0) +
      (title ? 48 : 0) +
      (abstract ? 32 : 0) +
      (contents ? 24 : 0) +
      (scoped.length ? 24 : 0) +
      (genre ? 24 : 0) +
      Math.min(3, sections.size) +
      Math.min(2, corroboration);
    c.adaptive = {
      eligible,
      admitted: false,
      score,
      evidenceRefs: refs,
      reason: eligible
        ? `Priority ${score}: ${[
            principal.length
              ? "source-grounded principal subject analysis"
              : "",
            title ? "title scope" : "",
            abstract ? "abstract scope" : "",
            contents ? "contents/chapter scope" : "",
            scoped.length ? "term-associated research framing" : "",
            genre ? c.genreGuidance!.reason : "",
            diverse ? "cross-section coverage (bounded weight)" : "",
            corroboration
              ? "independent retrieval corroboration (bounded weight)"
              : "",
          ]
            .filter(Boolean)
            .join("; ")}`
        : "Insufficient relevant, diverse or scope-bearing evidence beyond the baseline",
    };
    if (eligible) {
      const q = queues.get(c.dimension) ?? [];
      q.push(c);
      queues.set(c.dimension, q);
    }
  }
  for (const q of queues.values())
    q.sort(
      (a, b) =>
        b.adaptive!.score - a.adaptive!.score ||
        (a.lexicalRank ?? a.rank) - (b.lexicalRank ?? b.rank) ||
        a.id.localeCompare(b.id),
    );
  let remaining = capacity,
    round = 0;
  while (remaining > 0 && round < limits.perDimension) {
    let used = false;
    // Retain per-dimension rounds, but spend a truncated global round on
    // the strongest available candidates rather than vocabulary facet order.
    const leaders = [...queues.values()]
      .map((q) => q[round])
      .filter((c): c is CandidateRecord => !!c)
      .sort(
        (a, b) =>
          b.adaptive!.score - a.adaptive!.score || a.id.localeCompare(b.id),
      );
    for (const c of leaders) {
      if (!c || !remaining) continue;
      used = true;
      remaining--;
      c.admitted = true;
      c.adjudicationStatus = "not_offered";
      c.admissionRoute = "adaptive";
      c.admissionReason = "Adaptive admission: " + c.adaptive!.reason;
      c.adaptive!.admitted = true;
      c.requiredEvidenceRefs = [
        ...new Set([
          ...(c.requiredEvidenceRefs ?? []),
          ...c.adaptive!.evidenceRefs.slice(0, 3),
        ]),
      ];
    }
    if (!used) break;
    round++;
  }
  for (const c of inventory.filter((c) => c.adaptive?.eligible && !c.admitted))
    c.adaptive!.reason +=
      "; adaptive per-dimension/global candidate budget exhausted or disabled";
  return {
    limits,
    protectedCount,
    effectiveCandidateLimit: Math.max(limits.maxCandidates, protectedCount),
    protectedOverBudget: protectedCount > limits.maxCandidates,
    additional: capacity - remaining,
  };
}
