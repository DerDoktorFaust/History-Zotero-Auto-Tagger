import type { VocabularyEngine } from "../vocabulary/engine.ts";
import type { Assessment } from "../vocabulary/classification.ts";
import type { Publication } from "../pdf/extraction.ts";
import { normalize, normalizeSpacing } from "../vocabulary/normalization.ts";
import {
  explicitResearchArgument,
  normalizeQuote,
  type Passage,
} from "./evidence.ts";
import { titleAdjectiveVariants } from "./identity.ts";
import {
  parseTemporalExpression,
  temporalEvidenceEligible,
  temporalOrdinal,
  titleTemporalExpressions,
  type TemporalScopeTrace,
} from "./temporal-scope.ts";

const retrospective =
  /\b(?:memory|memories|remember\w*|commemorat\w*|memorials?|reception|representations?|historiograph\w*|legacy|legacies|aftermath|origins?|afterlives?|before|after|compar\w*|versus|to the|review of|erinner\w*|gedächtnis|rezeption|nachwirk\w*|vergleich\w*|ursprung|nach|vor|rezension)\b|\b(?:between|zwischen|from)\b(?! +\d{3,4}\b)/iu;
const article = "(?:(?:the|der|die|das|dem|des) )?";
const opening = new RegExp("^" + article + "$", "iu");
const timeFrame = new RegExp(
  "\\b(?:during|within|in|throughout|under|im|während|unter|zur zeit) " +
    article +
    "$",
  "iu",
);
const historicalFrame = new RegExp(
  "\\b(?:history of|\\p{L}*geschichte(?: von)?) " + article + "$",
  "iu",
);
const namedEnding =
  /^(?:$| *[.!?]$| *, ?\d{3,4}\b| +(?:between|zwischen|from|von) +\d{3,4}\b)/iu;

function titleMatches(engine: VocabularyEngine, variant: string) {
  const spans = engine.retrieval.matchSpans(variant);
  const ids = new Map<string, string>();
  for (const span of spans) {
    if (
      spans.some(
        (other) =>
          other.start <= span.start &&
          other.end >= span.end &&
          (other.start !== span.start || other.end !== span.end),
      )
    )
      continue;
    const before = variant.slice(0, span.start);
    const after = variant.slice(span.end);
    const temporal = timeFrame.test(before);
    const history = historicalFrame.test(before);
    if (!temporal && !history && !opening.test(before)) continue;
    const placeQualifier = spans.some(
      (other) =>
        other.start === span.end + 1 &&
        other.kind !== "contextual" &&
        other.candidateTermIds.some(
          (id) => engine.get(id)?.facet === "geography",
        ) &&
        namedEnding.test(variant.slice(other.end)),
    );
    if (!namedEnding.test(after) && !placeQualifier) continue;

    // A contextual name must be unambiguous, or an existing exact period alias
    // with a separate geographic reading already approved in the vocabulary.
    const exact = engine.lookup(span.expression);
    const contextualAlias =
      exact?.facet === "period" &&
      exact.aliases.some(
        (name) => normalize(name) === normalize(span.expression),
      ) &&
      engine.contextualLookup(span.expression)?.title_geography;
    const term =
      span.kind === "contextual"
        ? contextualAlias
          ? exact
          : span.candidateTermIds.length === 1 &&
            engine.get(span.candidateTermIds[0]!)
        : engine.get(span.candidateTermIds[0]!);
    if (!term) continue;
    if (term.facet === "period") {
      ids.set(term.id, span.expression);
      continue;
    }
    // Use paired, coextensive entries only when grammar makes the role temporal.
    // A conflict or state named as an actor remains in its own facet.
    if (term.facet !== "event" && term.facet !== "geography") continue;
    if (!temporal && !(history && term.facet === "geography")) continue;
    const date = term.historical_dates;
    if (date?.kind !== "conventional_or_event_extent") continue;
    const counterparts = term.related.flatMap((id) => {
      const other = engine.get(id);
      return other?.facet === "period" &&
        other.historical_dates?.kind === "conventional_or_event_extent" &&
        other.historical_dates.display === date.display
        ? [other]
        : [];
    });
    if (counterparts.length === 1)
      ids.set(counterparts[0]!.id, span.expression);
  }
  return ids;
}

export function mapTitlePeriods(
  engine: VocabularyEngine,
  passages: readonly Passage[],
): Assessment[] {
  const titles = passages.filter(
    (p) => p.kind === "title" && !p.source && temporalEvidenceEligible(p),
  );
  if (titles.length !== 1) return [];
  const p = titles[0]!;
  const title = normalizeSpacing(p.text).replace(
    /“[^”]+”|„[^“”]+[“”]|«[^»]+»|‘[^’]+’|"[^"]+"|(?<!\p{L})'[^']+'(?!\p{L})/gu,
    (quote) => "█".repeat(quote.length),
  );
  if (retrospective.test(title)) return [];
  const decisions = new Map<string, Assessment>();
  for (const clause of title.split(/[:;!?]| [–—] /gu).map((s) => s.trim())) {
    const [literal, ...variants] = titleAdjectiveVariants(clause);
    const exact = titleMatches(engine, literal!);
    const alternatives = exact.size
      ? [exact]
      : variants
          .map((variant) => titleMatches(engine, variant))
          .filter((matches) => matches.size);
    for (const [termId, expression] of alternatives[0] ?? [])
      if (alternatives.every((matches) => matches.has(termId))) {
        const dates = engine.get(termId)?.historical_dates;
        const extent =
          dates?.kind === "conventional_or_event_extent"
            ? parseTemporalExpression(
                dates.display.replace(/\s+\([^()]*\)$/u, ""),
              )
            : undefined;
        if (extent?.start && extent.end) {
          const start = temporalOrdinal(extent.start);
          const end = temporalOrdinal(extent.end);
          if (
            titleTemporalExpressions(clause).some(
              ({ expression: date, relativeToPublication }) =>
                !relativeToPublication &&
                date.start &&
                date.end &&
                (temporalOrdinal(date.end) < start ||
                  temporalOrdinal(date.start) > end),
            )
          )
            continue;
        }
        decisions.set(termId, {
          termId,
          status: "direct",
          rationale: `Deterministic title-derived periodization. “${expression}” names the historical setting.`,
          evidence: [`${p.id} — ${p.location}: “${normalizeQuote(p.text)}”`],
        });
      }
  }
  return [...decisions.values()];
}

export function periodCandidates(
  engine: VocabularyEngine,
  publication: Publication,
  scopes: readonly TemporalScopeTrace[],
  geography: readonly Assessment[],
  passages: readonly Passage[],
) {
  const verified = scopes.filter(
    (s) =>
      s.status === "mapped" &&
      s.role === "principal" &&
      !s.partial &&
      s.start &&
      s.end,
  );
  const titleScopes = verified.filter((s) => s.basis === "deterministic_title");
  const frames = titleScopes.length ? titleScopes : verified;
  if (!frames.length) return [];
  const places = geography.length
    ? engine.evaluate({
        publication,
        decisions: geography,
      }).assignedTermIds
    : [];
  const eligible = passages.filter(temporalEvidenceEligible);
  const refs = [
    ...new Set(frames.flatMap((scope) => scope.evidenceRefs)),
  ].filter((id) => eligible.some((p) => p.id === id));
  if (!refs.length) return [];
  const authorial = eligible.find(
    (p) =>
      (p.kind === "abstract" || p.kind === "body") &&
      (p.researchScope || explicitResearchArgument(p.text)) &&
      !sourceUse.test(p.text),
  );
  return engine.facet("period").flatMap((term) => {
    const years = term.period_candidate_years;
    if (
      !years ||
      !frames.every(
        (scope) =>
          scope.start?.era === "CE" &&
          scope.end?.era === "CE" &&
          scope.start.year >= years[0] &&
          scope.end.year <= years[1],
      )
    )
      return [];
    const region = term.geographical_scope ?? [];
    if (
      places.length &&
      region.length &&
      !places.some((id) => region.includes(id))
    )
      return [];
    return [
      {
        id: term.id,
        refs: [...new Set([...(authorial ? [authorial.id] : []), ...refs])],
        reason:
          `Verified principal chronology fits a broad period candidate window (${years.join("–")} CE)` +
          (places.length && region.length
            ? " and verified title geography supports the frame"
            : "") +
          ". Confirm substantive historical coverage.",
      },
    ];
  });
}

const sourceUse =
  /\b(?:reception of|later uses? of|cited as|quoted as|used as (?:sources?|models?|examples?)|served as (?:sources?|models?|examples?)|rezeption|als (?:quellen?|vorbild\w*|modell\w*|beispiel\w*) (?:genutzt|verwendet|dient\w*|herangezogen)|(?:antike\w*|mittelalterliche\w*) (?:texte|schriften|autoren)\b.*\b(?:rezeption|zitiert|übernommen|rezipiert))\b/iu;

export function hasPeriodScopeEvidence(
  engine: VocabularyEngine,
  termId: string,
  passages: readonly Passage[],
) {
  return passages.some((p) => {
    if (!temporalEvidenceEligible(p) || p.kind === "contents") return false;
    if (p.kind === "title")
      return mapTitlePeriods(engine, [p]).some((d) => d.termId === termId);
    if (!sourceUse.test(p.text)) return true;
    // In mixed passages, look for the proposed period outside the sentence
    // that describes later reuse, citations or textual models.
    return p.text
      .split(/(?<=[.!?])\s+/u)
      .some((sentence) =>
        engine.retrieval
          .matchSpans(normalizeSpacing(sentence))
          .some(
            (hit) =>
              hit.kind !== "contextual" &&
              hit.candidateTermIds.includes(termId) &&
              (!sourceUse.test(sentence) ||
                timeFrame.test(normalizeSpacing(sentence).slice(0, hit.start))),
          ),
      );
  });
}
