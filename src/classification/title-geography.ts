import type { Assessment } from "../vocabulary/classification.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import { normalizeSpacing } from "../vocabulary/normalization.ts";
import type { ContextExpression } from "../vocabulary/types.ts";
import { principalPassage, type Passage } from "./evidence.ts";
import { corroborateCity, titleAdjectiveVariants } from "./identity.ts";
import {
  parseTemporalExpression,
  temporalOrdinal,
  titleTemporalExpressions,
} from "./temporal-scope.ts";

const article = "(?:(?:the|der|die|das|dem|den|des) )?";
const clauseStart = new RegExp("^" + article + "$", "iu");
const locative = new RegExp(
  "\\b(?:in|within|throughout|across|between|im|zwischen|innerhalb|city of|stadt) " +
    article +
    "$",
  "iu",
);
const frame = new RegExp(
  "\\b(?:(?:history|histories|geography|(?:foreign|domestic|environmental|economic) policy) of |geschichte (?:von )?)" +
    article +
    "$",
  "iu",
);
const coordination = new RegExp(
  "^ *(?:, *(?:(?:and|und) )?|(?:and|und) )" + article + "$",
  "iu",
);
const placeEnding =
  /^(?:$| *[.!?]$| *,?(?: *\(?\d{3,4}\b| +(?:and|und|during|unter|während|since|seit|before|after|vor|nach|from|von)\b)| *, *$)/iu;
const clauseSeparator = /[:;!?]| [–—] /gu;
const citation =
  /\b(?:book review|review of|rezension|besprechung von|bibliography|bibliographie|(?:published|printed|delivered|presented) (?:by|in|at)|veröffentlicht (?:von|in)|vorgetragen (?:in|am))\b|\bISBN\b/iu;

function titleForms(title: string) {
  const forms = titleAdjectiveVariants(title);
  // A German genitive can attach -s to the place in a history-of construction.
  if (/\bGeschichte\b/iu.test(title))
    forms.push(
      ...forms.map((form) => form.replace(/\b(\p{Lu}\p{L}{3,})s\b/gu, "$1")),
    );
  return [...new Set(forms)];
}

function titleYears(title: string) {
  return titleTemporalExpressions(title).filter(({ literal }) =>
    /\d{3,4}|centur|jahrhundert/iu.test(literal),
  );
}

function fitsYears(
  dates: ReturnType<typeof titleYears>,
  start: number,
  end: number,
) {
  return dates.every(
    ({ expression, relativeToPublication }) =>
      !relativeToPublication &&
      !!expression.start &&
      !!expression.end &&
      temporalOrdinal(expression.start) >= start &&
      temporalOrdinal(expression.end) >= temporalOrdinal(expression.start) &&
      temporalOrdinal(expression.end) <= end,
  );
}

function namedContext(
  clause: string,
  rule: NonNullable<ContextExpression["title_geography"]>,
): boolean {
  if (!rule.years) return true;
  const dates = titleYears(clause);
  if (dates.length) return fitsYears(dates, ...rule.years);
  // Match whole cue words, retaining case for acronym disambiguators.
  const words = clause.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return !!rule.context?.some((expression) => {
    const cue = expression.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
    return (
      cue.length > 0 &&
      words.some((_, index) =>
        cue.every((word, offset) =>
          /^[A-Z]{2,}$/u.test(word)
            ? word === words[index + offset]
            : word.toLowerCase() === words[index + offset]?.toLowerCase(),
        ),
      )
    );
  });
}

/** Use only the parent bibliographic title, including any attached subtitle.
 * Lexical hits establish identity only in a substantive title position. */
export function mapTitleGeography(
  engine: VocabularyEngine,
  passages: readonly Passage[],
): Assessment[] {
  const titles = passages.filter(
    (p) =>
      p.kind === "title" &&
      principalPassage(p) &&
      !p.source &&
      !p.publicationForm,
  );
  // Chunks of a very long title lack reliable opening and closing boundaries.
  if (titles.length !== 1) return [];
  const evidence = titles[0]!;
  const original = normalizeSpacing(evidence.text);
  const title = original.replace(
    /“[^”]+”|„[^“”]+[“”]|«[^»]+»|‘[^’]+’|"[^"]+"|(?<!\p{L})'[^']+'(?!\p{L})/gu,
    (quote) => "█".repeat(quote.length),
  );
  if (!title || citation.test(title)) return [];

  const decisions = new Map<string, Assessment>();
  for (const clause of title.split(clauseSeparator).map((s) => s.trim())) {
    // Locations may qualify a work quoted in the title or an author rather
    // than the subject of the publication itself.
    if (
      /\b(?:novels?|romans?|films?|poems?|editions?|ausgaben)\b|\b(?:works|werke|letters|briefe) (?:of|by|von|des)\b/iu.test(
        clause,
      )
    )
      continue;
    const alternatives: Map<string, Assessment>[] = [];
    const dates = titleYears(clause);
    for (const variant of titleForms(clause)) {
      const matches = new Map<string, Assessment>();
      const spans = engine.retrieval.matchSpans(variant);
      let previousEnd = -1;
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
        const starts = clauseStart.test(before);
        const framed = frame.test(before);
        const continued =
          previousEnd >= 0 &&
          coordination.test(variant.slice(previousEnd, span.start));
        const administrativeLand =
          (starts || framed) &&
          /^ (?:defen[cs]e|military) estates?(?:\.?$|,? \(?\d{3,4})/iu.test(
            after,
          ) &&
          !/\b(?:overseas|abroad|foreign|ausland|übersee)\b/iu.test(clause);
        const timePosition =
          /^(?: in| im)\b/iu.test(after) &&
          titleYears(after).some(({ prefix }) =>
            /^ *(?:in|im) (?:the |dem |den )?$/iu.test(prefix),
          );
        if (
          !(
            administrativeLand ||
            ((starts || framed || continued || locative.test(before)) &&
              (placeEnding.test(after) || timePosition) &&
              !(starts && !after && span.caseSensitive))
          )
        )
          continue;

        const context =
          span.kind === "contextual"
            ? engine.contextualLookup(span.expression)?.title_geography
            : undefined;
        if (
          span.kind === "contextual" &&
          (!context || !namedContext(clause, context))
        )
          continue;
        const id = context?.term_id ?? span.candidateTermIds[0]!;
        const term = engine.get(id);
        if (term?.facet !== "geography") continue;
        const city = corroborateCity(engine, id, [evidence.id], [evidence]);
        if (city && !city.valid) continue;
        const identityDates = context
          ? engine.lookup(span.expression)?.historical_dates
          : term.historical_dates;
        if (
          dates.length &&
          identityDates?.kind === "conventional_or_event_extent"
        ) {
          const extent = parseTemporalExpression(
            identityDates.display.replace(/\s+\([^()]*\)$/u, ""),
          );
          if (
            extent?.start &&
            extent.end &&
            !fitsYears(
              dates,
              temporalOrdinal(extent.start),
              temporalOrdinal(extent.end),
            )
          )
            continue;
        }
        previousEnd = span.end;
        matches.set(id, {
          termId: id,
          status: "direct",
          rationale: `Deterministic title-derived geography. “${span.expression}” establishes the geographic subject.`,
          evidence: [`${evidence.id} — ${evidence.location}: “${original}”`],
        });
      }
      if (matches.size) alternatives.push(matches);
      if (variant === clause && matches.size) break;
    }
    // An exact title interpretation takes precedence. If inflection repair
    // finds competing readings, keep only the identities they agree on.
    for (const [id, match] of alternatives[0] ?? [])
      if (alternatives.every((other) => other.has(id)))
        decisions.set(id, match);
  }
  return [...decisions.values()];
}
