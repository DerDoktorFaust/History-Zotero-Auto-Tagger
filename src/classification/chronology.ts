import type { HistoricalYear } from "../vocabulary/types.ts";
import {
  CHRONOLOGY_POLICY,
  parseTemporalExpression,
  parseTemporalClaim,
  temporalClaimLabel,
  normalizeTemporalNumerals,
  temporalSpanYears,
  temporalScopeExpressions,
  titleTemporalExpressions,
  titlePublicationYear,
  temporalOrdinal,
  temporalYear,
  temporalClaimIssue,
  substantiveTemporalRole,
  temporalEvidenceEligible,
  type TemporalScopeTrace,
  type TemporalExpression,
} from "./temporal-scope.ts";
import { record } from "../llm/client.ts";
import type { Assessment } from "../vocabulary/classification.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import { normalize, normalizeSpacing } from "../vocabulary/normalization.ts";
import { titleAdjectiveVariants } from "./identity.ts";
import {
  normalizeQuote,
  passageCost,
  subjectDateText,
  explicitResearchArgument,
  type Passage,
} from "./evidence.ts";
import { citations } from "./responses.ts";

/** Candidate date tokens, not assignments. Metadata publication dates and
 * excluded front matter/reference passages cannot enter this set. */
export function observedSubjectYears(passages: readonly Passage[]): string[] {
  const years = new Set<string>();
  for (const p of passages.filter(temporalEvidenceEligible)) {
    if (p.kind === "item-type" || p.kind === "contents") continue;
    const normalized = normalizeTemporalNumerals(p.text);
    const text = p.kind === "body" ? subjectDateText(normalized) : normalized;
    for (const match of text.matchAll(/\b(\d{3,4})\b/gu))
      if (Number(match[1]) > 0) years.add(match[1]!);
    for (const match of text.matchAll(
      /\b(?:(BCE|BC|CE|AD)\s+)?(\d{1,4})(?:\s*(?:–|—|-|to)\s*(\d{1,4}))?(?:\s*(BCE|BC|CE|AD))?\b/giu,
    )) {
      if (!match[1] && !match[4]) continue;
      years.add(match[2]!);
      if (match[3]) years.add(match[3]);
    }
  }
  return [...years].sort((a, b) => Number(a) - Number(b));
}

/** Exclude date clauses that describe sources/citations or incidental context.
 * An explicit investigation of comparison/reception can itself be a subject. */
function calendarSubjectText(p: Passage): string {
  if (!temporalEvidenceEligible(p)) return "";
  const text = subjectDateText(normalizeTemporalNumerals(p.text));
  return text
    .split(/(?<=[.!?;])(?<!\b(?:c|ca|approx)\.)\s+/iu)
    .filter(
      (sentence) =>
        !/\b(?:published|publication date|copyright|cited|citation|references|bibliograph\w*|source[- ]material|(?:sources?|documents?|letters?|manuscripts?) (?:dated|from)|written in|printed in|edited by|university press|ISBN|doi)\b|©|\bpp?\.\s*\d|\b\d+\s*\(\d{4}\)/iu.test(
          sentence,
        ) &&
        !/\b(?:does not|do not) (?:cover|examine|investigate)|\boutside (?:the )?(?:scope|coverage)\b/iu.test(
          sentence,
        ) &&
        (!/\b(?:background|incidental|brief comparison|later reception)\b/iu.test(
          sentence,
        ) ||
          authorialScope(sentence)),
    )
    .join(" ");
}

/** Work-directed authorial prose, rather than placement in an introduction or
 * a model's asserted significance. Keep this separate from genre recognition. */
function authorialScope(text: string): boolean {
  return (
    explicitResearchArgument(text) ||
    /\b(?:(?:this|our|the present|the) (?:study|book|work|monograph|article|chapter|essay|paper|survey|account) (?:thus )?(?:examines|explores|investigates|traces|covers|studies|considers|follows|spans|begins|starts|ends|ranges|places|cent(?:ers|res) on|focuses on)|(?:my|our) (?:headline |principal |main )?(?:cast|focus|subject|coverage)|(?:I|we) (?:shall|will) (?:be dealing|deal|trace|examine)|\b(?:explored|examined|investigated|covered|traced) in (?:this|our) (?:book|study|article|chapter|work)|starting (?:this|the) book|(?:the )?(?:main|primary|principal) focus of (?:this|the|our) (?:study|book|work|article|chapter) (?:is|concerns|lies in)|chapter (?:[1-9]\d*|[IVX]+|one|two|three|four|five|six|seven|eight|nine)(?:,\s*["“][^"”]{1,100}["”],?)? (?:is (?:a|the) (?:\p{L}+ ){0,4}(?:chapter|section) that )?(?:examines|focuses on|explores|investigates|follows|covers|begins|starts|traces|analyzes|analyses)|(?:dieses buch|dieses kapitel|diese studie|die vorliegende arbeit) (?:befasst sich mit|untersucht|behandelt|konzentriert sich auf|analysiert))\b/iu.test(
      text,
    )
  );
}

function authorialDateText(text: string, explicitOnly = false): string {
  const sentences = text.split(
    /(?<=[!?;]|\p{L}{2}\.)(?<!\b(?:ca|approx)\.)\s+/u,
  );
  return sentences
    .filter(
      (sentence, index) =>
        (authorialScope(sentence) &&
          (!explicitOnly ||
            !/\b(?:background|incidental|brief comparison|later reception|previous research)\b/iu.test(
              sentence,
            ))) ||
        // Explicit anaphora can bind a preceding explanation to the current work.
        (!explicitOnly &&
          /\b(?:this|our) (?:essay|chapter|article|study|book) (?:examines|explores|investigates|traces) this (?:issue|process|period|development)\b/iu.test(
            sentences[index + 1] ?? "",
          ) &&
          !/\b(?:previous|earlier|prior|existing|other) (?:scholarship|studies|research)|\baccording to\b/iu.test(
            sentence,
          )),
    )
    .join(" ");
}

type ScopeProof = { passage: Passage; expressions: TemporalExpression[] };
function authoritativeScopes(
  passages: readonly Passage[],
  explicitOnly = false,
): ScopeProof[] {
  const titles = passages.filter(
    (p) => p.kind === "title" && temporalEvidenceEligible(p),
  );
  return passages.filter(temporalEvidenceEligible).flatMap((p) => {
    if (p.kind === "contents") return [];
    let text = calendarSubjectText(p);
    // The extracted opening title can contain a subtitle omitted by metadata.
    // It must begin with this parent's title, not a cited or reviewed work.
    const extractedTitle =
      p.kind === "body" &&
      titles.some((t) =>
        normalizeQuote(p.text)
          .toLowerCase()
          .startsWith(normalizeQuote(t.text).toLowerCase() + ":"),
      );
    const purpose =
      /\bto understand\b[^.!?]{0,150}\b(?:half (?:a )?millennium|five centuries) before\b/iu.test(
        text,
      ) &&
      titles.some((t) => {
        const words = t.text.toLowerCase().match(/[\p{L}]{5,}/gu) ?? [];
        return (
          new Set(words.filter((w) => text.toLowerCase().includes(w))).size >= 2
        );
      });
    if (extractedTitle) text = text.slice(0, 300).split(/[.!?]/u)[0]!;
    if (
      !(
        p.kind === "title" ||
        p.kind === "abstract" ||
        extractedTitle ||
        authorialScope(text) ||
        purpose ||
        p.source?.parentScope
      )
    )
      return [];
    const scopeText =
      p.kind === "title" ||
      extractedTitle ||
      (!explicitOnly &&
        (p.kind === "abstract" || purpose || p.source?.parentScope))
        ? text
        : authorialDateText(text, explicitOnly);
    const expressions = temporalScopeExpressions(scopeText);
    if (authorialScope(scopeText)) {
      // A scope can run from one dated person/event to another. Preserve only
      // those locally connected date annotations; ordinary citation parentheses
      // still pass through subjectDateText's exclusion above.
      for (const m of normalizeTemporalNumerals(p.text)
        .split(/(?<=[!?;]|\p{L}{2}\.)(?<!\b(?:ca|approx)\.)\s+/u)
        .filter(authorialScope)
        .join(" ")
        .matchAll(
          /\bfrom\s+[^.!?;]{0,100}?\((?:born|died|assassinated|established|founded)(?: in)?\s+(\d{1,4}\s*(?:BCE|BC|CE|AD))\)\s+to\s+[^.!?;]{0,100}?\((?:born|died|assassinated|established|founded)(?: in)?\s+(\d{1,4}\s*(?:BCE|BC|CE|AD))\)/giu,
        )) {
        const parsed = parseTemporalExpression(`${m[1]}–${m[2]}`);
        if (parsed) expressions.push(parsed);
      }
      for (const m of scopeText.matchAll(
        /\bbetween\s+((?:(?:c\.|ca\.|circa|about|approximately|around|roughly|approx\.?)\s*)?\d{1,4}(?:\s*(?:BCE|BC|CE|AD))?)\s+and\s+((?:(?:c\.|ca\.|circa|about|approximately|around|roughly|approx\.?)\s*)?\d{1,4}(?:\s*(?:BCE|BC|CE|AD))?)/giu,
      )) {
        const parsed = parseTemporalExpression(`${m[1]}–${m[2]}`);
        if (parsed) expressions.push(parsed);
      }
      for (const m of scopeText.matchAll(
        /\b(?:begins|starts|opens)\s+in\s+(\d{1,4}(?:\s*(?:BCE|BC|CE|AD))?)[^.!?;]{0,60}?\b(?:ends|closes|concludes)\s+in\s+(\d{1,4}(?:\s*(?:BCE|BC|CE|AD))?)/giu,
      )) {
        const parsed = parseTemporalExpression(`${m[1]}–${m[2]}`);
        if (parsed) expressions.push(parsed);
      }
    }
    return expressions.length ? [{ passage: p, expressions }] : [];
  });
}

/** Give high-confidence dated scope statements a small share of the existing
 * mixed analysis packet. General document sampling fills the rest. */
export function calendarScopePassages(
  passages: readonly Passage[],
  maxChars: number,
): Passage[] {
  const selected: Passage[] = [];
  const sections = new Set<string>();
  let used = 0;
  for (const { passage } of authoritativeScopes(
    passages.filter((p) => p.kind === "body" && authorialScope(p.text)),
  )) {
    if (
      passage.kind !== "body" ||
      !passage.section ||
      sections.has(passage.section)
    )
      continue;
    const cost = passageCost(passage);
    if (used + cost > maxChars) continue;
    sections.add(passage.section);
    selected.push(passage);
    used += cost;
    if (selected.length === 6) break;
  }
  return selected;
}

/** Rank evidence for temporal inference. Scope and structural evidence enter
 * first, with repeated headers and overlapping sections kept in proportion. */
export function chronologyEvidence(
  passages: readonly Passage[],
  maxChars: number,
): Passage[] {
  const eligible = passages.filter(temporalEvidenceEligible);
  const proofs = new Set(
    authoritativeScopes(eligible).map(({ passage }) => passage.id),
  );
  const metadata = eligible.filter(
    (p) => p.kind === "title" || p.kind === "abstract",
  );
  const body = eligible.filter(
    (p) => p.kind !== "title" && p.kind !== "abstract",
  );
  const ranked = body
    .map((p, index) => {
      const dateText = calendarSubjectText(p);
      const dated =
        temporalScopeExpressions(dateText).length > 0 ||
        /\b(?:\d{3,4}|\d{1,4}\s*(?:BCE|BC|CE|AD))\b/iu.test(dateText);
      const boundary =
        index < body.length * 0.18 || index >= body.length * 0.85;
      return {
        passage: p,
        index,
        score:
          (proofs.has(p.id) ? 32 : 0) +
          (p.kind === "contents" ? 23 : 0) +
          (authorialScope(dateText) ? 16 : 0) +
          (p.strategic || p.researchScope ? 10 : 0) +
          (dated ? 9 : 0) +
          (boundary ? 4 : 0),
      };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const selected: Passage[] = [];
  const ids = new Set<string>();
  const texts = new Set<string>();
  const sections = new Map<string, number>();
  let remaining = maxChars;
  const add = (passage: Passage) => {
    const signature = normalizeQuote(passage.text).toLowerCase();
    const cost = passageCost(passage);
    if (ids.has(passage.id) || texts.has(signature) || cost > remaining) return;
    ids.add(passage.id);
    texts.add(signature);
    selected.push(passage);
    remaining -= cost;
  };
  metadata.forEach(add);
  const reserve = Math.floor(remaining / 4);
  for (const { passage, score } of ranked) {
    if (remaining <= reserve || score < 9) break;
    const section = passage.section ?? passage.id;
    const used = sections.get(section) ?? 0;
    if (used >= 2) continue;
    const before = selected.length;
    add(passage);
    if (selected.length > before) sections.set(section, used + 1);
  }
  // Include dated prose from across the work and preserve earlier scopes when
  // the packet must be trimmed for a smaller model.
  const dated = ranked
    .filter((row) => row.score >= 9)
    .sort((a, b) => a.index - b.index);
  const slots = Math.min(
    dated.length,
    Math.max(1, Math.floor(remaining / 450)),
  );
  for (let i = 0; i < slots; i++) {
    const row = dated[Math.floor(((i + 0.5) * dated.length) / slots)];
    if (row) add(row.passage);
  }
  for (const row of ranked) if (row.score >= 9) add(row.passage);
  return selected;
}

function investigatedChronology(
  role: unknown,
  cited: readonly Passage[],
): boolean {
  return (
    !["historiographical", "reception"].includes(String(role)) ||
    cited.some((p) => {
      const text = calendarSubjectText(p);
      return (
        (p.kind === "title" ||
          p.kind === "abstract" ||
          authorialScope(text) ||
          p.researchScope ||
          p.source?.parentScope) &&
        /\b(?:historiograph\w*|reception|scholarship|interpretations|memory|remember\w*)\b/iu.test(
          text,
        )
      );
    })
  );
}

export interface PrincipalFrame {
  id: string;
  start: number;
  end: number;
  era: "CE" | "BCE";
}
/** Consistency bounds only: these never generate a calendar assignment. Apply
 * only to explicit within/during titles, never legacy/after/comparative titles. */
export function principalFrameConstraints(
  title: string,
  engine: VocabularyEngine,
): PrincipalFrame[] {
  if (
    /\b(?:after|before|between|legacy|memory|remember|reception|aftermath|nach|vor|erinnerung)\b/iu.test(
      title,
    )
  )
    return [];
  const frames: PrincipalFrame[] = [];
  for (const signal of engine.retrieval.matchText(title)) {
    const index = title.toLowerCase().indexOf(signal.expression.toLowerCase());
    if (
      index < 0 ||
      !/\b(?:during|within|in|während|im|unter)\s+(?:the |der |dem )?$/iu.test(
        title.slice(Math.max(0, index - 25), index),
      )
    )
      continue;
    for (const id of signal.candidateTermIds) {
      const term = engine.get(id)!;
      if (
        !["period", "event"].includes(term.facet) ||
        term.historical_dates?.kind !== "conventional_or_event_extent"
      )
        continue;
      const m = /^(\d{1,4})\s*[–-]\s*(\d{1,4})\s*(CE|BCE)$/u.exec(
        term.historical_dates.display,
      );
      if (m)
        frames.push({
          id,
          start: Number(m[1]),
          end: Number(m[2]),
          era: m[3] as "CE" | "BCE",
        });
    }
  }
  return frames;
}

function temporalDateObserved(p: Passage, date: HistoricalYear): boolean {
  if (p.kind === "contents") return false;
  const text = calendarSubjectText(p);
  for (const m of text.matchAll(new RegExp(`\\b${date.year}\\b`, "gu"))) {
    const suffix = text.slice(m.index + m[0].length);
    const prefix = text.slice(0, m.index);
    const marker =
      /^\s*(BCE|BC|CE|AD)\b/iu.exec(suffix)?.[1] ??
      /\b(BCE|BC|CE|AD)\s*$/iu.exec(prefix)?.[1];
    const clause = text.slice(
      Math.max(text.lastIndexOf(".", m.index), text.lastIndexOf(";", m.index)) +
        1,
      text.indexOf(".", m.index) < 0 ? text.length : text.indexOf(".", m.index),
    );
    if (
      marker
        ? (/^BC/iu.test(marker) ? "BCE" : "CE") === date.era
        : date.year >= 100 &&
          (date.era === "BCE"
            ? /\b(?:BCE|BC)\b/iu.test(clause) && !/\b(?:CE|AD)\b/iu.test(clause)
            : !/\b(?:BCE|BC)\b/iu.test(clause))
    )
      return true;
  }
  return false;
}

function calendarBins(
  engine: VocabularyEngine,
  expression: TemporalExpression,
  low: number,
  high: number,
  fine: boolean,
  approximate: boolean,
  coarseOnly = false,
  margin: number = CHRONOLOGY_POLICY.approximateBoundaryBufferYears,
  explicitInterval = false,
) {
  const candidates = engine.calendarCandidates(
    temporalYear(low),
    temporalYear(high),
  );
  const bins = candidates.flatMap((c) => {
    const d = c.term.historical_dates;
    if (!d || d.kind === "conventional_or_event_extent") return [];
    if (c.term.facet !== "chronology") return [];
    const first =
        d.kind === "open_calendar_bin" ? -Infinity : temporalOrdinal(d.start),
      last = temporalOrdinal(d.end);
    return [{ c, first, last, width: last - first + 1 }];
  });
  const decades = fine ? bins.filter((b) => b.width <= 10) : [];
  const coveredByDecades = (first: number, last: number) => {
    let next = first;
    for (const b of [...decades].sort((a, b) => a.first - b.first)) {
      if (b.last < next) continue;
      if (b.first > next) return false;
      next = b.last + 1;
    }
    return next > last;
  };
  let selected = [
    ...decades,
    ...bins.filter(
      (b) =>
        b.width > 10 &&
        !coveredByDecades(Math.max(low, b.first), Math.min(high, b.last)),
    ),
  ];
  if (expression.centuries && !approximate) {
    // Explicit conventional century expressions nominate only the stated
    // century labels. The vocabulary's operational boundaries are preserved.
    selected = bins.filter((b) => {
      const d = b.c.term.historical_dates;
      if (
        d?.kind !== "inclusive_calendar_bin" ||
        b.width < 90 ||
        b.width > 110 ||
        d.start.era !== expression.centuryEra
      )
        return false;
      const n =
        d.start.era === "BCE"
          ? Math.ceil(d.start.year / 100)
          : Math.floor(d.start.year / 100) + 1;
      return expression.centuries!.includes(n);
    });
  }
  if (approximate || coarseOnly) {
    // Verified continuous scope supports each century reached by its
    // conservative interior. Uncertain fringe years alone prove no bin.
    const innerLow = low + margin;
    const innerHigh = high - margin;
    selected = bins.filter(
      (b) =>
        b.width >= 90 &&
        b.width <= 110 &&
        ((low - margin >= b.first && high + margin <= b.last) ||
          (explicitInterval &&
            innerLow <= innerHigh &&
            innerLow <= b.last &&
            innerHigh >= b.first)),
    );
  }
  return {
    mappedIds: selected.map((b) => b.c.term.id),
    excludedIds: bins
      .filter((b) => !selected.includes(b))
      .map((b) => b.c.term.id),
  };
}

const titleReference =
  /\b(?:remember\w*|memory|memories|commemorat\w*|memorials?|representations?|reception|legac(?:y|ies)|aftermath|origins?|consequences?|impacts?|effects?|echoes|lessons|anniversar\w*|eve of|before|after|until|publication|copyright|edition|ISBN|doi|erinner\w*|gedenk\w*|gedächtnis|rezeption|nachwirk\w*|nachgeschichte|folgen|auswirk\w*|ursprung|ursprünge|entstehung|vor|nach|ausgabe|auflage)\b/iu;
const sinceTitle = /\b(?:since|seit)\b/iu;

function namedTitleScopes(engine: VocabularyEngine, title: string) {
  const variants = titleAdjectiveVariants(normalizeSpacing(title));
  const matches = variants.flatMap((variant) =>
    engine.retrieval.matchText(variant).flatMap((signal) => {
      const existingAlias =
        signal.kind === "contextual" &&
        engine.contextualLookup(signal.expression)?.title_geography &&
        engine.lookup(signal.expression);
      const ids =
        signal.kind !== "contextual"
          ? signal.candidateTermIds
          : existingAlias &&
              existingAlias.aliases.some(
                (name) => normalize(name) === normalize(signal.expression),
              )
            ? [existingAlias.id]
            : [];
      if (!ids.length) return [];
      const needle = normalizeSpacing(signal.expression);
      const folded = variant.toLowerCase();
      const index = folded.indexOf(needle.toLowerCase());
      // Repeated matches can have different grammatical roles.
      if (index < 0 || signal.occurrences !== 1) return [];
      const before = folded.slice(0, index);
      const after = folded.slice(index + needle.length);
      if (
        !/(?:^|[:;]\s*)(?:the |der |die |das )?$/u.test(before) &&
        !/\b(?:during|within|in|throughout|under|im|während|unter|zur zeit)\s+(?:of |the |der |dem |den |das |des )*$/u.test(
          before,
        ) &&
        !/\b(?:history of|geschichte)\s+(?:the |des |der )?$/u.test(before)
      )
        return [];
      if (after && !/^\s*(?:[,:;.!?)]|[–—]\s|\s+(?:and|und)\s)/u.test(after))
        return [];
      return ids.flatMap((id) => {
        const term = engine.get(id);
        const dates = term?.historical_dates;
        if (
          !term ||
          !["period", "event"].includes(term.facet) ||
          dates?.kind !== "conventional_or_event_extent"
        )
          return [];
        const expression = parseTemporalExpression(
          dates.display.replace(/\s+\([^()]*\)$/u, ""),
        );
        return expression?.start && expression.end
          ? [
              {
                literal: signal.expression,
                expression,
                id,
                index,
                length: needle.length,
                dates: dates.display,
              },
            ]
          : [];
      });
    }),
  );
  return matches.filter((match) => {
    const sameStart = matches.filter((other) => other.index === match.index);
    return (
      sameStart.every((other) => other.length <= match.length) &&
      sameStart
        .filter((other) => other.length === match.length)
        .every((other) => other.dates === match.dates)
    );
  });
}

/** A positive title proof stands on bibliographic metadata alone. */
export function mapTitleChronology(
  engine: VocabularyEngine,
  title: string,
  passages: readonly Passage[],
  publicationDate = "",
) {
  const decisions = new Map<string, Assessment>();
  const scopes: TemporalScopeTrace[] = [];
  if (!engine.capabilities.calendarMapping || titleReference.test(title))
    return { decisions: [...decisions.values()], scopes };
  const hasSince = sinceTitle.test(title);
  if (
    hasSince &&
    !titleTemporalExpressions(title).some(
      (match) => match.relativeToPublication && sinceTitle.test(match.literal),
    )
  )
    return { decisions: [...decisions.values()], scopes };
  const publicationEnd = titlePublicationYear(publicationDate);
  for (const p of passages.filter(
    (p) => p.kind === "title" && temporalEvidenceEligible(p),
  )) {
    const numeric = titleTemporalExpressions(p.text).filter(
      ({ expression, prefix, suffix, relativeToPublication }) => {
        if (/[/\d-]$/u.test(prefix) || /^[/\d-]/u.test(suffix)) return false;
        if (relativeToPublication) {
          return (
            /^(?:\s*[),:;]|\s*[.!?]?\s*$)/u.test(suffix) &&
            !/\b(?:published|reprinted|digitized|catalogu?ed|available|online|erschienen|veröffentlicht|digitalisiert|verfügbar)\s*$/iu.test(
              prefix,
            )
          );
        }
        const preposition =
          /\b(?:in|during|from|between|throughout|im|in den|in der|in the|during the|zwischen|von|während(?: der| des)?)\s+$/iu.test(
            prefix,
          );
        const delimiter = /(?:^|[,:;–—]\s*)$/u.test(prefix);
        const closed = !suffix || /^\s*[):;,.!?]/u.test(suffix);
        const point =
          expression.start &&
          expression.end &&
          temporalOrdinal(expression.start) === temporalOrdinal(expression.end);
        if (point)
          return (
            (closed && (preposition || delimiter)) ||
            (!prefix && /^\s+(?:in|im)\s/iu.test(suffix))
          );
        if (preposition || delimiter || expression.centuries) return true;
        if (
          expression.precision === "decade" &&
          /\b(?:the|der|den)\s+$/iu.test(prefix)
        )
          return true;
        return closed && /[\s(]$/u.test(prefix);
      },
    );
    const named = hasSince ? [] : namedTitleScopes(engine, p.text);
    const byScope = new Map<string, TemporalScopeTrace>();
    for (const scope of [...numeric, ...named]) {
      const { expression, literal } = scope;
      const relative =
        "relativeToPublication" in scope && scope.relativeToPublication;
      const start = expression.start;
      const end = relative ? publicationEnd : expression.end;
      if (
        !start ||
        (!relative && !end) ||
        (start.era === "CE" && start.year > 2099) ||
        (end?.era === "CE" && end.year > 2099)
      )
        continue;
      const approximate =
        expression.precision === "approximate" && !expression.centuries;
      const span = end ? temporalSpanYears(start, end) : 0;
      const fine =
        span > 0 &&
        !approximate &&
        !expression.centuries &&
        span <= CHRONOLOGY_POLICY.maxDecadeSpanYears;
      const reversed = !!end && span <= 0;
      const mapped = reversed
        ? { mappedIds: [], excludedIds: [] }
        : calendarBins(
            engine,
            expression,
            temporalOrdinal(start),
            temporalOrdinal(end ?? start),
            fine,
            approximate,
            false,
            CHRONOLOGY_POLICY.approximateBoundaryBufferYears,
            span > 1,
          );
      if (!mapped.mappedIds.length && !relative) continue;
      const reason = relative
        ? reversed
          ? "The Zotero publication year " +
            end!.year +
            " precedes the title's starting year. The interval is unresolved."
          : end
            ? "Deterministic title-derived chronology. Relative endpoint resolved to the Zotero publication year " +
              end.year +
              "."
            : "No reliable Zotero publication year for the relative endpoint. Only the calendar bin supported by the starting date can be established."
        : "id" in scope
          ? "Deterministic title-derived chronology from the vocabulary's dated period or event (" +
            scope.dates +
            ")."
          : "Deterministic title-derived chronology from explicit calendar scope.";
      const key = JSON.stringify([
        start,
        end,
        expression.centuries,
        mapped.mappedIds,
      ]);
      const existing = byScope.get(key);
      if (existing) {
        if ("id" in scope && !existing.namedPeriodIds?.includes(scope.id))
          existing.namedPeriodIds?.push(scope.id);
        continue;
      }
      const trace: TemporalScopeTrace = {
        expression: literal,
        role: "principal",
        status: mapped.mappedIds.length ? "mapped" : "withheld",
        reason,
        basis: "deterministic_title",
        precision: end ? expression.precision : "open",
        start,
        end,
        continuity:
          "id" in scope || reversed || !end
            ? undefined
            : span === 1
              ? "point"
              : expression.centuries &&
                  expression.centuries.length !== Math.round(span / 100)
                ? "discontinuous"
                : "continuous",
        namedPeriodIds: "id" in scope ? [scope.id] : [],
        granularity: fine ? "decade" : "century",
        ...(!end && mapped.mappedIds.length ? { partial: true } : {}),
        evidenceRefs: [p.id],
        provenance: [
          { ref: p.id, relationship: "bibliographic title or subtitle" },
        ],
        ...mapped,
      };
      if (end && !reversed)
        trace.boundaryNotice = calendarBoundaryNotice(expression, start, end);
      byScope.set(key, trace);
      for (const termId of mapped.mappedIds)
        if (!decisions.has(termId))
          decisions.set(termId, {
            termId,
            status: "direct",
            rationale: reason,
            evidence: citations([p.id], [p], "chronology").evidence,
          });
    }
    scopes.push(...byScope.values());
  }
  return { decisions: [...decisions.values()], scopes };
}

function calendarBoundaryNotice(
  expression: TemporalExpression,
  start: HistoricalYear,
  end: HistoricalYear,
) {
  if (
    (start.era === "CE" && (expression.centuries || start.year % 100 === 0)) ||
    (end.era === "CE" && end.year % 100 === 0)
  )
    return "Released CE bins use operational 00–99 boundaries (first CE bin 1–99), unlike conventional 01–00 centuries; released bounds and original scope are preserved.";
}

// One validated scope mapper serves initial analysis and subsequent adjudication.
// Observed-bin recovery below is a conservative fallback, never gap filling.
export function mapSubjectRanges(
  raw: unknown,
  engine: VocabularyEngine,
  passages: readonly Passage[],
  frames: readonly PrincipalFrame[] = [],
): {
  decisions: Assessment[];
  warnings: string[];
  scopes: TemporalScopeTrace[];
} {
  const decisions: Assessment[] = [],
    warnings: string[] = [],
    scopes: TemporalScopeTrace[] = [];
  const scopeProofs = authoritativeScopes(passages);
  const corroboratingPoints = new Set(
    (Array.isArray(raw) ? raw : []).flatMap((value) => {
      const r = record(value);
      const x = r ? parseTemporalClaim(r) : undefined;
      if (
        !r ||
        temporalClaimIssue(r) ||
        !substantiveTemporalRole(r.role) ||
        r.certainty !== "confident" ||
        r.scopeCertainty === "uncertain" ||
        !x?.start ||
        !x.end ||
        temporalOrdinal(x.start) !== temporalOrdinal(x.end) ||
        !citations(r.evidence, passages, "chronology").valid
      )
        return [];
      return passages
        .filter(
          (p) =>
            (r.evidence as string[]).includes(p.id) &&
            p.kind === "body" &&
            temporalEvidenceEligible(p) &&
            temporalDateObserved(p, x.start!),
        )
        .map((p) => p.source?.independenceKey ?? p.id);
    }),
  );
  for (const value of Array.isArray(raw) ? raw : []) {
    const row = record(value);
    const refs = Array.isArray(row?.evidence)
      ? row.evidence.filter((v): v is string => typeof v === "string")
      : [];
    const trace: TemporalScopeTrace = {
      expression: row ? temporalClaimLabel(row) : "Invalid expression",
      role: String(row?.role ?? "unknown"),
      status: "withheld",
      reason: "",
      certainty: String(row?.certainty ?? "unspecified"),
      scopeCertainty: String(row?.scopeCertainty ?? "unspecified"),
      basis: String(row?.basis ?? "unspecified"),
      boundary: String(row?.boundary ?? "inclusive"),
      namedPeriodIds: Array.isArray(row?.namedPeriodIds)
        ? row.namedPeriodIds.filter(
            (id): id is string =>
              typeof id === "string" && engine.get(id)?.facet === "period",
          )
        : [],
      evidenceRefs: refs,
      provenance: passages
        .filter((p) => refs.includes(p.id))
        .map((p) => ({
          ref: p.id,
          relationship: p.source
            ? p.source.parentScope
              ? "attributed parent scope in secondary source"
              : "primary parent text"
            : p.kind === "body" || p.kind === "contents"
              ? "primary parent text"
              : "parent metadata",
          ...(p.source ? { attachment: p.source.key } : {}),
        })),
      mappedIds: [],
      excludedIds: [],
    };
    scopes.push(trace);
    const withhold = (
      reason: string,
      excluded = false,
      category = "Unsupported scope",
    ) => {
      trace.reason = `${category}: ${reason}`;
      trace.status = excluded ? "excluded" : "withheld";
      if (!excluded)
        warnings.push(
          `Subject-date mapping withheld for ${trace.expression}: ${reason}.`,
        );
    };
    const issue = temporalClaimIssue(value);
    if (issue || !row) {
      withhold(issue ?? "Malformed scope", false, "Parsing failure");
      continue;
    }
    if (!substantiveTemporalRole(row.role)) {
      withhold(
        "Context, background, incidental, publication or uncertain significance is not substantive scope",
        true,
      );
      continue;
    }
    if (row.scopeCertainty === "uncertain") {
      withhold(
        "Substantive temporal scope is uncertain",
        false,
        "Temporal ambiguity",
      );
      continue;
    }
    const expression = parseTemporalClaim(row);
    if (!expression) {
      withhold(
        row.version === 2 &&
          record(row.start)?.unit === "unknown" &&
          record(row.end)?.unit === "unknown"
          ? "No verified calendar endpoints were returned"
          : "Malformed, reversed, ambiguous or unsupported temporal expression; year zero is prohibited",
        false,
        row.version === 2 &&
          record(row.start)?.unit === "unknown" &&
          record(row.end)?.unit === "unknown"
          ? "Temporal ambiguity"
          : "Parsing failure",
      );
      continue;
    }
    trace.precision = expression.precision;
    trace.start = expression.start;
    trace.end = expression.end;
    trace.continuity = String(row.continuity ?? "unspecified");
    const correctedPrecision =
      row.precision !== undefined &&
      row.precision !== expression.precision &&
      row.precision !== "approximate";
    const cited = passages.filter((p) => refs.includes(p.id));
    if (cited.length !== refs.length) {
      withhold(
        "Parent-scope evidence references were not offered",
        false,
        "Evidence provenance",
      );
      continue;
    }
    if (cited.some((p) => !temporalEvidenceEligible(p))) {
      withhold(
        "Cited passages are ineligible for parent chronology",
        false,
        "Evidence provenance",
      );
      continue;
    }
    const supportsExpression = (observed: TemporalExpression) => {
      if (
        !observed.start ||
        !observed.end ||
        !expression.start ||
        !expression.end
      )
        return false;
      const lo = temporalOrdinal(observed.start),
        hi = temporalOrdinal(observed.end);
      const a = temporalOrdinal(expression.start),
        b = temporalOrdinal(expression.end);
      const continuous =
        !observed.centuries ||
        observed.centuries.length ===
          Math.abs(observed.centuries[0]! - observed.centuries.at(-1)!) + 1;
      return (
        continuous &&
        ((lo === a &&
          hi === b &&
          (observed.precision !== "approximate" ||
            expression.precision === "approximate" ||
            (!!observed.centuries && !!expression.centuries))) ||
          // Broad explicit coverage warrants contained centuries, never detailed
          // decades or unverified exact model endpoints.
          ((observed.precision === "century" ||
            (!!expression.centuries &&
              observed.precision === "year" &&
              hi - lo >= 50)) &&
            a >= lo &&
            b <= hi &&
            (expression.precision === "century" ||
              row.granularity === "century" ||
              b - a + 1 >= CHRONOLOGY_POLICY.maxDecadeSpanYears)))
      );
    };
    const proof = scopeProofs.find(({ expressions }) =>
      expressions.some(supportsExpression),
    );
    const independentCentury =
      row.certainty === "uncertain" &&
      expression.start &&
      expression.end &&
      !expression.centuries &&
      scopeProofs.find(
        ({ passage, expressions }) =>
          (refs.includes(passage.id) || passage.kind === "title") &&
          expressions.some(
            (observed) =>
              observed.centuries?.length === 1 &&
              engine
                .calendarCandidates(expression.start!, expression.end!)
                .some(({ term }) => {
                  const d = term.historical_dates;
                  return (
                    d?.kind === "inclusive_calendar_bin" &&
                    temporalSpanYears(d.start, d.end) >= 90 &&
                    temporalSpanYears(d.start, d.end) <= 110 &&
                    d.start.era === observed.centuryEra &&
                    (d.start.era === "BCE"
                      ? Math.ceil(d.start.year / 100)
                      : Math.floor(d.start.year / 100) + 1) ===
                      observed.centuries?.[0] &&
                    temporalOrdinal(d.start) <=
                      temporalOrdinal(expression.start!) &&
                    temporalOrdinal(d.end) >= temporalOrdinal(expression.end!)
                  );
                }),
          ),
      );
    const corroboration = proof || independentCentury;
    if (corroboration && !refs.includes(corroboration.passage.id)) {
      refs.push(corroboration.passage.id);
      cited.push(corroboration.passage);
      trace.provenance.push({
        ref: corroboration.passage.id,
        relationship: corroboration.passage.source
          ? "primary parent text"
          : "parent metadata",
        ...(corroboration.passage.source
          ? { attachment: corroboration.passage.source.key }
          : {}),
      });
    }
    const checked = citations(refs, passages, "chronology");
    const principalPoint =
      expression.start &&
      expression.end &&
      temporalOrdinal(expression.start) === temporalOrdinal(expression.end) &&
      row.certainty === "confident" &&
      corroboratingPoints.size >= 2 &&
      cited.some(
        (p) =>
          p.kind === "body" &&
          temporalDateObserved(p, expression.start!) &&
          ((row.version === undefined && row.precision === undefined) ||
            p.researchScope ||
            p.strategic ||
            p.source?.parentScope ||
            explicitResearchArgument(calendarSubjectText(p))),
      );
    if (
      !checked.valid ||
      (!checked.sufficient && !principalPoint && !corroboration)
    ) {
      withhold("Insufficient citeable substantive scope evidence");
      continue;
    }
    const folded = (s: string) =>
      normalizeQuote(s)
        .toLowerCase()
        .replace(/[–—-]/gu, "-")
        .replace(/\s*-\s*/gu, "-");
    const literal =
      !!corroboration ||
      cited.some((p) => {
        const text = calendarSubjectText(p);
        const scopedText =
          p.kind === "title" ||
          p.kind === "abstract" ||
          p.researchScope ||
          p.source?.parentScope
            ? text
            : authorialDateText(text);
        return (
          (expression.precision !== "century" &&
            typeof row.range === "string" &&
            folded(scopedText).includes(folded(row.range))) ||
          (expression.precision === "open" &&
            !expression.qualifiedBoundaries &&
            scopedText
              .match(
                /\b(?:since|after|before|until|from)\s+\d{1,4}(?:\s*(?:BCE|BC|CE|AD))?/giu,
              )
              ?.some((text) => {
                const observed = parseTemporalExpression(text);
                return (
                  observed?.precision === "open" &&
                  observed.start?.year === expression.start?.year &&
                  observed.start?.era === expression.start?.era &&
                  observed.end?.year === expression.end?.year &&
                  observed.end?.era === expression.end?.era
                );
              })) ||
          temporalScopeExpressions(scopedText).some(
            (observed) =>
              observed.start &&
              observed.end &&
              expression.start &&
              expression.end &&
              temporalOrdinal(observed.start) ===
                temporalOrdinal(expression.start) &&
              temporalOrdinal(observed.end) ===
                temporalOrdinal(expression.end) &&
              // Approximate source bounds cannot prove exact model endpoints.
              (observed.precision !== "approximate" ||
                expression.precision === "approximate" ||
                (!!observed.centuries && !!expression.centuries)) &&
              (!observed.centuries ||
                (expression.centuries
                  ? JSON.stringify(observed.centuries) ===
                    JSON.stringify(expression.centuries)
                  : observed.centuries.length ===
                    Math.abs(
                      observed.centuries[0]! - observed.centuries.at(-1)!,
                    ) +
                      1)),
          )
        );
      });
    const endpointPresent = (date: HistoricalYear) =>
      cited.some((p) => temporalDateObserved(p, date));
    const synthesized =
      row.basis === "synthesized" &&
      row.certainty === "confident" &&
      typeof row.rationale === "string" &&
      row.rationale.trim().length >= 15 &&
      expression.start &&
      expression.end &&
      endpointPresent(expression.start) &&
      endpointPresent(expression.end) &&
      new Set(
        cited
          .filter((p) => p.kind === "body")
          .map((p) => p.source?.independenceKey ?? p.id),
      ).size >= 2;
    if (!literal && !synthesized && !principalPoint) {
      withhold(
        "Principal endpoints/scope were not verified; a date list is not continuous coverage",
      );
      continue;
    }
    if (!investigatedChronology(row.role, cited)) {
      withhold(
        "Historiographical/reception chronology is not established as the object of investigation",
      );
      continue;
    }
    if (["discontinuous", "unknown"].includes(String(row.continuity))) {
      withhold(
        "Discontinuous or unknown coverage requires separate supported intervals; no gap filling",
        false,
        "Temporal ambiguity",
      );
      continue;
    }
    const start = expression.start,
      end = expression.end;
    if (!start || !end) {
      // An open endpoint does not establish continuous coverage through the
      // present or into the indefinite past. Only an exact released open bin
      // can be established from an explicit open expression.
      const open =
        !start &&
        end &&
        engine
          .facet("chronology")
          .find(
            (t) =>
              t.historical_dates?.kind === "open_calendar_bin" &&
              temporalOrdinal(t.historical_dates.end) === temporalOrdinal(end),
          );
      if (
        open &&
        literal &&
        !expression.qualifiedBoundaries &&
        row.certainty !== "uncertain"
      ) {
        trace.granularity = "open";
        trace.status = "mapped";
        trace.reason =
          "Explicit scope matches the released open calendar bin; no invented endpoint";
        trace.mappedIds = [open.id];
        if (!decisions.some((d) => d.termId === open.id))
          decisions.push({
            termId: open.id,
            status: "direct",
            rationale: `Deterministic temporal mapping: ${trace.expression}. ${trace.reason}`,
            evidence: checked.evidence,
          });
      } else
        withhold(
          "Open-ended scope retained without invented boundaries; narrower evidenced intervals are required",
          false,
          "Temporal ambiguity",
        );
      continue;
    }
    let low = temporalOrdinal(start),
      high = temporalOrdinal(end);
    if (row.boundary === "exclusive") {
      if (
        !cited.some((p) =>
          /\b(?:exclusive|excluding (?:the )?endpoints)\b/iu.test(p.text),
        )
      ) {
        withhold("Exclusive boundaries lack explicit source support");
        continue;
      }
      low++;
      high--;
    }
    if (low > high || (row.continuity === "point" && low !== high)) {
      withhold("Empty interval or contradictory point continuity");
      continue;
    }
    const modelApproximate =
      expression.precision === "approximate" || row.precision === "approximate";
    const sameYearInterval = (observed: TemporalExpression) =>
      !observed.centuries &&
      (observed.precision === "year" || observed.precision === "approximate") &&
      !!observed.start &&
      !!observed.end &&
      temporalOrdinal(observed.start) === temporalOrdinal(start) &&
      temporalOrdinal(observed.end) === temporalOrdinal(end);
    const explicitInterval =
      modelApproximate || row.certainty === "uncertain"
        ? authoritativeScopes(
            cited.filter((p) =>
              scopeProofs.some(
                (scope) =>
                  scope.passage === p &&
                  scope.expressions.some(sameYearInterval),
              ),
            ),
            true,
          ).flatMap(({ expressions }) => expressions.filter(sameYearInterval))
        : [];
    // Only evidence that independently states the same endpoints can remove
    // approximation. A coarse unit's expanded boundary is not an exact year.
    const exactBounds =
      modelApproximate &&
      (row.version !== 2 ||
        [record(row.start), record(row.end)].every(
          (e) =>
            e?.unit === "year" &&
            (e.qualifier === "whole" || e.qualifier === "approximate"),
        )) &&
      explicitInterval.some((e) => e.precision === "year");
    if (exactBounds) trace.precision = "year";
    const approximate =
      !exactBounds &&
      !expression.centuries &&
      (modelApproximate ||
        cited.some((p) =>
          new RegExp(
            `(?:c\\.|ca\\.|circa|about|approximately|around|roughly)\\s*${start.year}\\b`,
            "iu",
          ).test(p.text),
        ));
    const coarseOnly =
      row.certainty === "uncertain" &&
      !expression.centuries &&
      expression.precision !== "decade";
    if (
      row.role === "principal" &&
      frames.length &&
      !frames.some(
        (f) =>
          start.era === f.era &&
          end.era === f.era &&
          Math.min(start.year, end.year) >= Math.min(f.start, f.end) &&
          Math.max(start.year, end.year) <= Math.max(f.start, f.end),
      ) &&
      !authoritativeScopes(
        cited.filter((p) => p.kind !== "title"),
        true,
      ).some(({ expressions }) => expressions.some(supportsExpression))
    ) {
      withhold(
        "Outside the explicitly named principal frame; background cannot extend scope",
      );
      continue;
    }
    // Legacy synthesized rows may establish observed bins, but never bridge a
    // large gap by taking the minimum and maximum independently mentioned dates.
    if (!literal && high - low >= 10) {
      withhold(
        "Synthesized endpoints alone do not establish continuous intervening coverage",
      );
      continue;
    }
    const span = temporalSpanYears(temporalYear(low), temporalYear(high));
    const fine =
      !approximate &&
      !coarseOnly &&
      !(proof && proof.expressions.some((e) => e.precision === "century")) &&
      expression.precision !== "century" &&
      row.granularity !== "century" &&
      span <= CHRONOLOGY_POLICY.maxDecadeSpanYears;
    trace.granularity = fine ? "decade" : "century";
    Object.assign(
      trace,
      calendarBins(
        engine,
        expression,
        low,
        high,
        fine,
        approximate,
        coarseOnly,
        independentCentury || (proof && !approximate)
          ? 0
          : CHRONOLOGY_POLICY.approximateBoundaryBufferYears,
        explicitInterval.length > 0,
      ),
    );
    trace.boundaryNotice = calendarBoundaryNotice(expression, start, end);
    if (!trace.mappedIds.length) {
      withhold(
        approximate || coarseOnly
          ? "Uncertain boundaries do not safely establish a released century bin"
          : "No approved calendar bin at the supported precision",
        false,
        coarseOnly ? "Temporal ambiguity" : "Unsupported scope",
      );
      continue;
    }
    trace.status = "mapped";
    if (coarseOnly || approximate) trace.partial = true;
    trace.reason =
      approximate || coarseOnly
        ? "Evidence establishes the selected coarse calendar coverage. Narrower coverage remains unresolved, with no exact endpoints asserted"
        : `Validated ${row.role} ${fine ? "narrow scope; approved decades where available, otherwise centuries" : "broad/coarse scope; decades excluded by granularity policy"}`;
    if (exactBounds)
      trace.reason +=
        ". Explicit authorial scope verifies the proposed endpoint years";
    if (correctedPrecision)
      trace.reason +=
        ". Legacy precision was reconciled with the validated temporal expression";
    if (expression.qualifiedBoundaries && !exactBounds)
      trace.reason +=
        "; qualified century boundaries retained without precise endpoint years";
    if (proof)
      trace.reason +=
        "; authoritative parent scope corroborated at the mapped granularity, without asserting additional exact endpoints";
    for (const termId of trace.mappedIds)
      if (!decisions.some((d) => d.termId === termId))
        decisions.push({
          termId,
          status: "direct",
          rationale: `Deterministic temporal mapping from ${trace.expression}. ${trace.reason}.${trace.boundaryNotice ? " " + trace.boundaryNotice : ""}`,
          evidence: checked.evidence,
        });
  }
  return { decisions, warnings, scopes };
}

/** Verified calendar evidence also resolves weak model claims on required
 * calendar ancestors. The unchanged reducer subsequently makes them inherited. */
export function calendarAssessments(
  engine: VocabularyEngine,
  roots: readonly Assessment[],
): Assessment[] {
  const result = new Map(roots.map((d) => [d.termId, d]));
  function visit(root: Assessment, id: string) {
    for (const parent of engine.get(id)?.implies ?? []) {
      if (engine.get(parent)?.facet !== "chronology" || result.has(parent))
        continue;
      result.set(parent, {
        ...root,
        termId: parent,
        rationale: `Approved calendar implication from ${engine.get(root.termId)!.label}. ${root.rationale}`,
      });
      visit(root, parent);
    }
  }
  for (const root of roots) visit(root, root.termId);
  return [...result.values()];
}

/** Recover supported bins, not invented interval endpoints. A model can identify
 * the correct principal frame yet supply its conventional boundary years. Require
 * independently dated, topic-bearing prose corroboration (or chapter scope
 * plus dated prose) before deriving a bin. The dedicated path also requires distinct observed years. This never expands an event into calendar tags. */
export function mapSupportedPrincipalBins(
  raw: unknown,
  engine: VocabularyEngine,
  passages: readonly Passage[],
  title: string,
  frames: readonly PrincipalFrame[] = [],
  options: { requireDistinctYears?: boolean } = {},
): {
  decisions: Assessment[];
  warnings: string[];
  provenance: CalendarFallbackProof[];
} {
  const decisions: Assessment[] = [],
    provenance: CalendarFallbackProof[] = [];
  if (
    !Array.isArray(raw) ||
    !raw.length ||
    !engine.capabilities.calendarMapping
  )
    return { decisions, warnings: [], provenance };
  const stop = new Set(
    "during within chapter article study historical history research investigated scope between before after with from into their this that world second first biography short volume culture cultures".split(
      " ",
    ),
  );
  const topicStems = (label: string) => [
    ...new Set(
      (
        label
          .normalize("NFKC")
          .toLowerCase()
          .match(/[\p{L}]{3,}/gu) ?? []
      )
        .filter((word) => !stop.has(word))
        .map((word) => word.slice(0, 5)),
    ),
  ];
  const titleStems = topicStems(title);
  const biographicalName = /\bbiography\b/iu.test(title)
    ? title.split(":")[0]?.trim().split(/\s+/u).at(-1)?.toLowerCase()
    : undefined;
  const eligible = passages.filter(temporalEvidenceEligible);
  const byId = new Map(eligible.map((p) => [p.id, p]));
  const contents = (p: Passage) =>
    p.kind === "contents" ||
    /^(?:[ivxlc]+\s+)?(?:(?:brief|table of) )?contents\b/iu.test(p.text);
  const observations = eligible.flatMap((p) => {
    if (
      !["abstract", "body"].includes(p.kind) ||
      contents(p) ||
      /cataloging.in.publication|cataloguing.in.publication/iu.test(p.text)
    )
      return [];
    const text = calendarSubjectText(p).replace(
      /^.{0,140}?\b\d{3,5}\s*[-–—]\s*\d{2,4}\s*(?:BCE|CE|BC|AD)?\s*(?=\d{1,3}\s+\d{1,3}\s|\p{Lu}{2})/u,
      "",
    );
    return text
      .split(/(?<=[.!?;])(?<!\b(?:c|ca|approx)\.)\s+/iu)
      .flatMap((sentence) => {
        if (
          sentence.length < 45 ||
          /\b(?:background|incidental|brief comparison|later reception|according to|previous scholarship|historiography|footnotes?|works cited|archival reference)\b/iu.test(
            sentence,
          )
        )
          return [];
        const explicit = authorialScope(sentence);
        const expressions = temporalScopeExpressions(sentence);
        const years = [
          ...sentence.matchAll(
            /\b(?:(BCE|BC|CE|AD)\s+)?(\d{1,4})(?![\p{L}\p{N}]|[–—-]\d{1,2}\b)(?:\s*(BCE|BC|CE|AD)\b)?/giu,
          ),
        ].flatMap((m): HistoricalYear[] => {
          const year = Number(m[2]),
            marker = m[3] ?? m[1];
          if (
            !year ||
            (!marker &&
              !/\b(?:in|by|from|since|until|after|before|around|about|circa|during|between|and|of|im|seit|bis|um)\s+(?:the\s+)?$|\b(?:January|February|March|April|May|June|July|August|September|October|November|December)(?:\s+\d{1,2},?)?\s*$/iu.test(
                sentence.slice(0, m.index),
              ))
          )
            return [];
          const era = /^BC/iu.test(marker ?? "") ? "BCE" : "CE";
          if (
            (era === "CE" && year > 2099) ||
            (!marker && /\b(?:BCE|BC)\b/iu.test(sentence))
          )
            return [];
          return [{ year, era }];
        });
        const dates = [
          ...expressions.flatMap((e) =>
            e.start && e.end ? [{ start: e.start, end: e.end }] : [],
          ),
          ...years.map((year) => ({ start: year, end: year })),
        ];
        return dates.length
          ? [
              {
                p,
                explicit,
                dates,
                text: sentence.normalize("NFKC").toLowerCase(),
                signature: normalizeQuote(sentence).toLowerCase(),
              },
            ]
          : [];
      });
  });
  const bins = engine.facet("chronology").flatMap((term) => {
    const dates = term.historical_dates;
    return dates?.kind === "inclusive_calendar_bin"
      ? [
          {
            id: term.id,
            first: temporalOrdinal(dates.start),
            last: temporalOrdinal(dates.end),
            width: temporalSpanYears(dates.start, dates.end),
          },
        ]
      : [];
  });
  for (const value of raw) {
    const r = record(value);
    if (
      !r ||
      temporalClaimIssue(r) ||
      !substantiveTemporalRole(r.role) ||
      !(
        r.scopeCertainty === "confident" ||
        (r.scopeCertainty !== "uncertain" && r.certainty === "confident")
      ) ||
      typeof r.rationale !== "string" ||
      r.rationale.trim().length < 15 ||
      !Array.isArray(r.evidence)
    )
      continue;
    const x = parseTemporalClaim(r);
    if (!x?.start || !x.end) continue;
    const lo = temporalOrdinal(x.start) + (r.boundary === "exclusive" ? 1 : 0);
    const hi = temporalOrdinal(x.end) - (r.boundary === "exclusive" ? 1 : 0);
    if (lo > hi || (x.end.era === "CE" && x.end.year > 2099)) continue;
    const cited = r.evidence.flatMap((ref) => byId.get(ref) ?? []);
    if (
      cited.length !== r.evidence.length ||
      !investigatedChronology(r.role, cited)
    )
      continue;
    const citedIds = new Set(cited.map((p) => p.id));
    const subjectStems =
      r.version === 2 && typeof r.subject === "string"
        ? topicStems(r.subject)
        : [];
    const anchors = cited.filter(
      (p) =>
        (p.kind === "abstract" || contents(p)) &&
        temporalScopeExpressions(calendarSubjectText(p)).some(
          (e) =>
            e.start &&
            e.end &&
            temporalOrdinal(e.start) === temporalOrdinal(x.start!) &&
            temporalOrdinal(e.end) === temporalOrdinal(x.end!),
        ),
    );
    const narrow =
      r.granularity !== "century" &&
      x.precision !== "century" &&
      temporalSpanYears(x.start, x.end) <= CHRONOLOGY_POLICY.maxDecadeSpanYears;
    const buckets = new Map<
      string,
      {
        refs: Set<string>;
        locations: Set<string>;
        signatures: Set<string>;
        datesByRef: Map<string, Set<string>>;
        explicitRef?: string;
      }
    >();
    for (const observation of observations) {
      const { p, explicit, text: folded, signature, dates } = observation;
      const topic = [titleStems, subjectStems].some(
        (stems) => stems.filter((stem) => folded.includes(stem)).length >= 2,
      );
      const biography =
        biographicalName &&
        folded.match(/\p{L}+/gu)?.includes(biographicalName);
      if (
        !(citedIds.has(p.id) && (explicit || anchors.length)) &&
        !topic &&
        !biography
      )
        continue;
      if (p.kind === "abstract" && !explicit) continue;
      for (const date of dates) {
        const first = temporalOrdinal(date.start),
          last = temporalOrdinal(date.end);
        if (
          first > hi ||
          last < lo ||
          first > last ||
          (p.kind === "abstract" &&
            (first === last || (last - first > 9 && last - first !== 99))) ||
          (r.role !== "secondary" &&
            frames.length &&
            !frames.some(
              (f) =>
                f.era === date.start.era &&
                f.era === date.end.era &&
                Math.min(date.start.year, date.end.year) >=
                  Math.min(f.start, f.end) &&
                Math.max(date.start.year, date.end.year) <=
                  Math.max(f.start, f.end),
            ))
        )
          continue;
        const candidates = bins.filter(
          (bin) => bin.first <= first && bin.last >= last,
        );
        const decades = candidates.filter((bin) => bin.width <= 10);
        const selected =
          narrow && decades.length
            ? decades
            : candidates.filter((bin) => bin.width >= 90 && bin.width <= 110);
        for (const { id } of selected) {
          const bucket = buckets.get(id) ?? {
            refs: new Set<string>(),
            locations: new Set<string>(),
            signatures: new Set<string>(),
            datesByRef: new Map<string, Set<string>>(),
          };
          const location = p.source?.independenceKey ?? p.section ?? p.location;
          const independent =
            !bucket.locations.has(location) &&
            !bucket.signatures.has(signature);
          if (independent) {
            bucket.refs.add(p.id);
            bucket.locations.add(location);
            bucket.signatures.add(signature);
          }
          if (independent || bucket.refs.has(p.id)) {
            const values = bucket.datesByRef.get(p.id) ?? new Set<string>();
            values.add(first === last ? String(first) : `${first}–${last}`);
            bucket.datesByRef.set(p.id, values);
          }
          // An explicit, locally bounded authorial scope can prove the bin.
          if (explicit && citedIds.has(p.id) && first !== last)
            bucket.explicitRef = p.id;
          buckets.set(id, bucket);
        }
      }
    }
    for (const [termId, bucket] of buckets) {
      if (decisions.some((d) => d.termId === termId)) continue;
      const evidenceRefs = [...bucket.refs];
      // Put the evidence which establishes the bin first in the trace.
      const first = bucket.explicitRef ?? evidenceRefs[0];
      if (!first) continue;
      const firstDates = bucket.datesByRef.get(first) ?? new Set<string>();
      const second = evidenceRefs.find(
        (ref) =>
          ref !== first &&
          (!options.requireDistinctYears ||
            [...(bucket.datesByRef.get(ref) ?? [])].some(
              (date) => !firstDates.has(date) || date.includes("–"),
            ) ||
            [...firstDates].some((date) => date.includes("–"))),
      );
      if (
        !bucket.explicitRef &&
        !second &&
        !(
          anchors.length &&
          (!options.requireDistinctYears ||
            [...firstDates].some((date) => date.includes("–")))
        )
      )
        continue;
      const refs = [
        ...new Set([
          first,
          ...(second ? [second] : []),
          ...anchors.map((p) => p.id),
          ...evidenceRefs,
        ]),
      ].slice(0, 4);
      const checked = citations(refs, passages, "chronology");
      if (!checked.valid || !(checked.sufficient || bucket.explicitRef))
        continue;
      const uncertainty =
        "Only independently observed calendar coverage is established; exact interval endpoints and additional bins remain unverified.";
      const source = temporalClaimLabel(r);
      decisions.push({
        termId,
        status: "direct",
        rationale: `Verified ${r.role} calendar bin from substantive dated evidence within proposed scope ${source}. ${uncertainty}`,
        evidence: checked.evidence,
      });
      provenance.push({
        basis:
          r.role === "secondary" ? "secondary_analysis" : "principal_analysis",
        source,
        refs,
        observations: [
          ...new Set(
            refs.flatMap((ref) => [...(bucket.datesByRef.get(ref) ?? [])]),
          ),
        ],
        termIds: [termId],
        uncertainty,
      });
    }
  }
  return { decisions, warnings: [], provenance };
}

/** Literal coarse expressions supplement the unchanged exact-year schema. */
export function mapCorroboratedDecades(
  engine: VocabularyEngine,
  passages: readonly Passage[],
  title: string,
  frames: readonly PrincipalFrame[],
  alreadyMapped: ReadonlySet<string>,
) {
  const decisions: Assessment[] = [];
  const scopes: TemporalScopeTrace[] = [];
  if (!engine.capabilities.calendarMapping) return { decisions, scopes };
  const titleWords = [
    ...new Set(
      (title.toLowerCase().match(/\p{L}{4,}/gu) ?? [])
        .filter(
          (word) =>
            !/^(?:this|that|with|from|during|into|history|historical|study|through|between|über|zwischen|während|geschichte)$/u.test(
              word,
            ),
        )
        .map((word) => word.slice(0, 5)),
    ),
  ];
  const candidates = new Map<
    number,
    {
      ref: string;
      location: string;
      sentence: string;
      scope: boolean;
      literal: string;
    }[]
  >();
  for (const p of passages) {
    if (p.kind !== "body" || !temporalEvidenceEligible(p)) continue;
    const prose = calendarSubjectText(p);
    for (const sentence of prose.split(/(?<=[.!?;])\s+/u)) {
      if (
        sentence.length < 45 ||
        /\b(?:background|incidental|comparison|according to|cited|footnotes?|references?|reprinted|anniversar\w*|historiograph\w*|scholarship|researchers?)\b/iu.test(
          sentence,
        )
      )
        continue;
      const folded = sentence.normalize("NFKC").toLowerCase();
      const scope = authorialScope(sentence);
      // Require the decade to date the passage's own analysis. A list of
      // decades, a running head or an attribution cannot establish a bin.
      if (
        !scope &&
        titleWords.filter((word) => folded.includes(word)).length < 2
      )
        continue;
      for (const m of sentence.matchAll(
        /\b(?:in|during|throughout|by|since|into|from|im|seit|bis|während|von)\s+(?:(?:the|den|der|die)\s+)?(?:(?:early|mid|late|frühen|späten|mittleren)[\s\p{Pd}\u00ad]+)?([1-9]\d{2,3})(?:s|er(?:-?Jahre)?)(?![\p{L}\p{N}]|\s*(?:BCE?\b|v\.\s*Chr))/giu,
      )) {
        const year = Number(m[1]);
        if (year % 10 || year > 2090) continue;
        const rows = candidates.get(year) ?? [];
        const location = p.source?.independenceKey ?? p.section ?? p.location;
        const signature = normalizeQuote(folded);
        if (
          rows.some(
            (row) => row.sentence === signature || row.location === location,
          )
        )
          continue;
        rows.push({
          ref: p.id,
          location,
          sentence: signature,
          scope,
          literal: m[0],
        });
        candidates.set(year, rows);
      }
    }
  }
  for (const [year, rows] of candidates) {
    const anchor = rows.find((row) => row.scope);
    if (
      !anchor &&
      frames.length &&
      !frames.some(
        (f) => f.era === "CE" && year <= f.end && year + 9 >= f.start,
      )
    )
      continue;
    if (rows.length < (anchor ? 2 : 3)) continue;
    const selected = anchor
      ? [anchor, ...rows.filter((row) => row !== anchor).slice(0, 2)]
      : rows.slice(0, 3);
    const refs = selected.map((row) => row.ref);
    const checked = citations(refs, passages, "chronology");
    if (!checked.valid || !checked.sufficient) continue;
    const start: HistoricalYear = { era: "CE", year };
    const end: HistoricalYear = { era: "CE", year: year + 9 };
    const mappedIds = engine
      .calendarCandidates(start, end)
      .flatMap(({ term }) => {
        const dates = term.historical_dates;
        return term.facet === "chronology" &&
          dates?.kind === "inclusive_calendar_bin" &&
          dates.start.year === year &&
          dates.end.year === year + 9 &&
          !alreadyMapped.has(term.id)
          ? [term.id]
          : [];
      });
    if (!mappedIds.length) continue;
    const reason =
      "Independent substantive passages corroborate this decade. Continuous coverage and exact endpoints remain unresolved.";
    scopes.push({
      expression: selected[0]!.literal,
      role: "principal",
      status: "mapped",
      reason,
      basis: "corroborated_calendar_bin",
      precision: "decade",
      granularity: "decade",
      evidenceRefs: refs,
      provenance: refs.map((ref) => ({
        ref,
        relationship: "substantive dated prose",
      })),
      mappedIds,
      excludedIds: [],
      partial: true,
    });
    for (const termId of mappedIds)
      decisions.push({
        termId,
        status: "direct",
        rationale: reason,
        evidence: checked.evidence,
      });
  }
  return { decisions, scopes };
}

/** Literal coarse expressions supplement the unchanged exact-year schema. */
export function observedCalendarExpressions(
  passages: readonly Passage[],
): string[] {
  const result = new Set(observedSubjectYears(passages));
  for (const p of passages.filter((p) =>
    ["body", "title", "abstract"].includes(p.kind),
  ))
    for (const m of subjectDateText(p.text).matchAll(/\b(\d{3,4})s\b/gu))
      if (Number(m[1]) % 10 === 0) result.add(m[1] + "s");
  return [...result];
}
export interface PeriodScopeProof {
  id: string;
  score: number;
  evidence: string[];
}
export interface CalendarFallbackProof {
  basis: "principal_analysis" | "secondary_analysis" | "validated_period";
  source: string;
  refs: string[];
  observations: string[];
  termIds: string[];
  uncertainty: string;
}
export function calendarScopeFallback(
  engine: VocabularyEngine,
  passages: readonly Passage[],
  raw: unknown,
  periods: readonly PeriodScopeProof[] = [],
  frames: readonly PrincipalFrame[] = [],
): { decisions: Assessment[]; provenance: CalendarFallbackProof[] } {
  const decisions: Assessment[] = [],
    provenance: CalendarFallbackProof[] = [];
  type Observation = {
    ref: string;
    start: number;
    end: number;
    era: "CE" | "BCE";
    literal: string;
  };
  const observe = (refs: readonly string[], constrainToPrincipal = true) =>
    passages
      .filter(
        (p) =>
          temporalEvidenceEligible(p) &&
          refs.includes(p.id) &&
          ["body", "abstract", "title"].includes(p.kind) &&
          p.text.length >= 80,
      )
      .flatMap((p) => {
        const text = calendarSubjectText(p),
          out: Observation[] = [];
        for (const m of text.matchAll(
          /\b(?:(BCE|BC|CE|AD)\s+)?(\d{1,4})(s)?(?:\s*(BCE|BC|CE|AD))?\b/giu,
        )) {
          const year = Number(m[2]),
            marker = m[4] ?? m[1],
            era: "CE" | "BCE" = /^BC/iu.test(marker ?? "") ? "BCE" : "CE";
          const before = text.slice(Math.max(0, m.index - 100), m.index);
          if (
            !year ||
            (year < 100 && !marker) ||
            (era === "CE" && year > 2099) ||
            (!marker && !m[3] && !temporalDateObserved(p, { year, era })) ||
            /(?:published|publication|copyright|©|reference|bibliograph\w*|ISBN|doi|\bpp?\.)[^.!?;]*$/iu.test(
              before,
            )
          )
            continue;
          if (m[3] && year % 10 !== 0) continue;
          const end = m[3]
            ? era === "CE"
              ? year + 9
              : Math.max(1, year - 9)
            : year;
          if (
            constrainToPrincipal &&
            frames.length &&
            !frames.some(
              (f) =>
                f.era === era &&
                Math.min(year, end) >= Math.min(f.start, f.end) &&
                Math.max(year, end) <= Math.max(f.start, f.end),
            )
          )
            continue;
          out.push({ ref: p.id, start: year, end, era, literal: m[0] });
        }
        return out;
      });
  const propose = (
    basis: CalendarFallbackProof["basis"],
    source: string,
    refs: string[],
    obs: Observation[],
    decade?: number,
  ) => {
    if (
      new Set(obs.map((o) => o.ref)).size < 2 ||
      new Set(obs.map((o) => `${o.start}/${o.end}/${o.era}`)).size < 2
    )
      return;
    if (new Set(obs.map((o) => o.era)).size !== 1) return;
    const era = obs[0]!.era;
    const bins = engine
      .calendarCandidates({ year: obs[0]!.start, era })
      .filter((c) => {
        const d = c.term.historical_dates;
        if (d?.kind !== "inclusive_calendar_bin") return false;
        const lo = Math.min(d.start.year, d.end.year),
          hi = Math.max(d.start.year, d.end.year),
          width = hi - lo + 1;
        return (
          (decade !== undefined
            ? width <= 10 && lo === decade
            : width >= 90 && width <= 110) &&
          obs.every(
            (o) =>
              Math.min(o.start, o.end) >= lo && Math.max(o.start, o.end) <= hi,
          )
        );
      });
    const checked = citations(refs, passages, "chronology");
    if (!checked.valid || !checked.sufficient || !bins.length) return;
    const ids = bins.map((c) => c.term.id);
    const uncertainty =
      "Only the corroborated coarse calendar bin is established; exact principal boundaries and full coverage of the bin are not asserted.";
    provenance.push({
      basis,
      source,
      refs: [...new Set(obs.map((o) => o.ref))],
      observations: [...new Set(obs.map((o) => o.literal))],
      termIds: ids,
      uncertainty,
    });
    for (const termId of ids)
      if (!decisions.some((d) => d.termId === termId))
        decisions.push({
          termId,
          status: "direct",
          rationale: `Conservative calendar scope fallback (${basis}: ${source}) from independently observed substantive dates. ${uncertainty}`,
          evidence: checked.evidence,
        });
  };
  for (const value of Array.isArray(raw) ? raw : []) {
    const r = record(value);
    if (
      !r ||
      !!temporalClaimIssue(r) ||
      r.scopeCertainty === "uncertain" ||
      !substantiveTemporalRole(r.role) ||
      !(r.scopeCertainty === "confident" || r.certainty === "confident") ||
      typeof r.rationale !== "string" ||
      r.rationale.trim().length < 15 ||
      !Array.isArray(r.evidence)
    )
      continue;
    if (
      r.continuity === "discontinuous" ||
      r.continuity === "unknown" ||
      r.precision === "approximate" ||
      r.precision === "open" ||
      r.boundary === "exclusive" ||
      r.granularity === "century" ||
      !citations(r.evidence, passages, "chronology").valid
    )
      continue;
    const refs = r.evidence.filter((v): v is string => typeof v === "string"),
      obs = observe(refs, r.role !== "secondary");
    if (
      passages.some(
        (p) => refs.includes(p.id) && !temporalEvidenceEligible(p),
      ) ||
      !investigatedChronology(
        r.role,
        passages.filter((p) => refs.includes(p.id)),
      )
    )
      continue;
    const x = parseTemporalClaim(r);
    const decade = x?.start?.year;
    // A decade claim must occur literally in eligible evidence.
    if (
      x?.precision !== "decade" ||
      x.start?.era !== "CE" ||
      !decade ||
      x.end?.year !== decade + 9 ||
      !refs.some((ref) =>
        passages.some(
          (p) =>
            p.id === ref &&
            temporalScopeExpressions(calendarSubjectText(p)).some(
              (observed) =>
                observed.precision === "decade" &&
                observed.start?.year === decade &&
                observed.end?.year === decade + 9,
            ),
        ),
      )
    )
      continue;
    if (decade % 100 !== 0)
      propose(
        r.role === "secondary" ? "secondary_analysis" : "principal_analysis",
        temporalClaimLabel(r),
        refs,
        obs.filter(
          (o) => o.era === "CE" && o.start >= decade && o.end <= decade + 9,
        ),
        decade,
      );
    if (
      !decisions.some((d) =>
        engine
          .calendarCandidates({ year: decade, era: "CE" })
          .some((c) => c.term.id === d.termId),
      )
    )
      propose(
        r.role === "secondary" ? "secondary_analysis" : "principal_analysis",
        temporalClaimLabel(r),
        refs,
        obs,
      );
  }
  // Named periods provide consistency bounds only, never invented dates. This
  // route requires a central, validated period AND independently dated citations.
  for (const proof of periods.filter((p) => p.score === 3)) {
    const t = engine.get(proof.id),
      dates = t?.historical_dates;
    if (t?.facet !== "period" || dates?.kind !== "conventional_or_event_extent")
      continue;
    const extent = dates.display.replace(/\s+\([^()]*\)$/u, "");
    const bounds = parseTemporalExpression(extent);
    if (!/\b(?:BCE|BC|CE|AD)\b/iu.test(extent) || !bounds?.start || !bounds.end)
      continue;
    const lo = temporalOrdinal(bounds.start);
    const hi = temporalOrdinal(bounds.end);
    const obs = observe(proof.evidence).filter((o) => {
      const start = temporalOrdinal({ year: o.start, era: o.era });
      const end = temporalOrdinal({ year: o.end, era: o.era });
      return Math.min(start, end) >= lo && Math.max(start, end) <= hi;
    });
    // A broad verified period may contain several independently demonstrated
    // centuries. Partition observed dates; never fill unobserved intervening bins.
    const byCentury = new Map<string, Observation[]>();
    for (const o of obs)
      for (const c of engine.calendarCandidates({
        year: o.start,
        era: o.era,
      })) {
        const d = c.term.historical_dates;
        if (d?.kind !== "inclusive_calendar_bin") continue;
        const lo = Math.min(d.start.year, d.end.year),
          hi = Math.max(d.start.year, d.end.year);
        if (
          hi - lo + 1 < 90 ||
          hi - lo + 1 > 110 ||
          Math.min(o.start, o.end) < lo ||
          Math.max(o.start, o.end) > hi
        )
          continue;
        byCentury.set(c.term.id, [...(byCentury.get(c.term.id) ?? []), o]);
      }
    for (const observations of byCentury.values())
      propose(
        "validated_period",
        proof.id,
        [...new Set(observations.map((o) => o.ref))],
        observations,
      );
  }
  return { decisions, provenance };
}
