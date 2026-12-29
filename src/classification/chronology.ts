import type { HistoricalYear } from "../vocabulary/types.ts";
import {
  CHRONOLOGY_POLICY,
  parseTemporalExpression,
  parseTemporalClaim,
  temporalScopeExpressions,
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
import {
  normalizeQuote,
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
    const text = p.kind === "body" ? subjectDateText(p.text) : p.text;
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
  const text = subjectDateText(p.text);
  return text
    .split(/(?<=[.!?;])\s+/u)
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
          explicitResearchArgument(sentence)),
    )
    .join(" ");
}

/** Work-directed authorial prose, rather than placement in an introduction or
 * a model's asserted significance. Keep this separate from genre recognition. */
function authorialScope(text: string): boolean {
  return (
    explicitResearchArgument(text) ||
    /\b(?:(?:this|our|the present|the) (?:study|book|work|monograph|article|chapter|essay|paper|survey|account) (?:covers|studies|spans|begins|starts|ends|ranges|places)|(?:my|our) (?:headline |principal |main )?(?:cast|focus|subject|coverage)|(?:I|we) (?:shall|will) (?:be dealing|deal|trace|examine)|starting (?:this|the) book)\b/iu.test(
      text,
    )
  );
}

type ScopeProof = { passage: Passage; expressions: TemporalExpression[] };
function authoritativeScopes(passages: readonly Passage[]): ScopeProof[] {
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
    const expressions = temporalScopeExpressions(text);
    if (authorialScope(text)) {
      // A scope can run from one dated person/event to another. Preserve only
      // those locally connected date annotations; ordinary citation parentheses
      // still pass through subjectDateText's exclusion above.
      for (const m of p.text.matchAll(
        /\bfrom\s+[^.!?;]{0,100}?\((?:born|died|assassinated|established|founded)(?: in)?\s+(\d{1,4}\s*(?:BCE|BC|CE|AD))\)\s+to\s+[^.!?;]{0,100}?\((?:born|died|assassinated|established|founded)(?: in)?\s+(\d{1,4}\s*(?:BCE|BC|CE|AD))\)/giu,
      )) {
        const parsed = parseTemporalExpression(`${m[1]}–${m[2]}`);
        if (parsed) expressions.push(parsed);
      }
      for (const m of text.matchAll(
        /\bbetween\s+(\d{1,4}(?:\s*(?:BCE|BC|CE|AD))?)\s+and\s+(\d{1,4}(?:\s*(?:BCE|BC|CE|AD))?)/giu,
      )) {
        const parsed = parseTemporalExpression(`${m[1]}–${m[2]}`);
        if (parsed) expressions.push(parsed);
      }
      for (const m of text.matchAll(
        /\b(?:begins|starts|opens)\s+in\s+(\d{1,4}(?:\s*(?:BCE|BC|CE|AD))?)[^.!?;]{0,60}?\b(?:ends|closes|concludes)\s+in\s+(\d{1,4}(?:\s*(?:BCE|BC|CE|AD))?)/giu,
      )) {
        const parsed = parseTemporalExpression(`${m[1]}–${m[2]}`);
        if (parsed) expressions.push(parsed);
      }
    }
    return expressions.length ? [{ passage: p, expressions }] : [];
  });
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
      const x =
        typeof r?.range === "string" ? parseTemporalClaim(r) : undefined;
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
      expression:
        typeof row?.range === "string"
          ? row.range.slice(0, 160)
          : "Invalid expression",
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
        "Malformed, reversed, ambiguous or unsupported temporal expression; year zero is prohibited",
        false,
        "Parsing failure",
      );
      continue;
    }
    trace.precision = expression.precision;
    trace.start = expression.start;
    trace.end = expression.end;
    trace.continuity = String(row.continuity ?? "unspecified");
    if (
      row.precision !== undefined &&
      row.precision !== expression.precision &&
      row.precision !== "approximate"
    ) {
      withhold("Declared temporal precision contradicts the expression");
      continue;
    }
    const cited = passages.filter((p) => refs.includes(p.id));
    if (
      cited.length !== refs.length ||
      cited.some((p) => !temporalEvidenceEligible(p))
    ) {
      withhold("Invalid, unoffered or ineligible parent-scope provenance");
      continue;
    }
    const proof =
      row.certainty === "confident" &&
      scopeProofs.find(({ expressions }) =>
        expressions.some((observed) => {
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
        }),
      );
    if (proof && !refs.includes(proof.passage.id)) {
      refs.push(proof.passage.id);
      cited.push(proof.passage);
      trace.provenance.push({
        ref: proof.passage.id,
        relationship: proof.passage.source
          ? "primary parent text"
          : "parent metadata",
        ...(proof.passage.source
          ? { attachment: proof.passage.source.key }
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
          (row.precision === undefined ||
            p.researchScope ||
            p.strategic ||
            p.source?.parentScope ||
            explicitResearchArgument(calendarSubjectText(p))),
      );
    if (!checked.valid || (!checked.sufficient && !principalPoint && !proof)) {
      withhold("Insufficient citeable substantive scope evidence");
      continue;
    }
    const folded = (s: string) =>
      normalizeQuote(s)
        .toLowerCase()
        .replace(/[–—-]/gu, "-")
        .replace(/\s*-\s*/gu, "-");
    const scopeWording = (p: Passage) =>
      p.kind === "title" ||
      p.kind === "abstract" ||
      p.researchScope ||
      p.source?.parentScope ||
      authorialScope(calendarSubjectText(p));
    const literal =
      !!proof ||
      cited.some(
        (p) =>
          scopeWording(p) &&
          ((expression.precision !== "century" &&
            folded(calendarSubjectText(p)).includes(
              folded(row.range as string),
            )) ||
            temporalScopeExpressions(calendarSubjectText(p)).some(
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
            )),
      );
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
      if (open && literal && row.certainty !== "uncertain") {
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
    const approximate =
      !expression.centuries &&
      (expression.precision === "approximate" ||
        row.precision === "approximate" ||
        cited.some((p) =>
          new RegExp(
            `(?:c\\.|ca\\.|circa|about|approximately)\\s*${start.year}\\b`,
            "iu",
          ).test(p.text),
        ));
    if (
      row.certainty === "uncertain" &&
      !expression.centuries &&
      !approximate &&
      !["century", "decade"].includes(expression.precision)
    ) {
      withhold(
        "Exact temporal boundaries remain uncertain; only independently observed bins may be recovered",
        false,
        "Temporal ambiguity",
      );
      continue;
    }
    if (
      row.role === "principal" &&
      frames.length &&
      !frames.some(
        (f) =>
          start.era === f.era &&
          end.era === f.era &&
          Math.min(start.year, end.year) >= Math.min(f.start, f.end) &&
          Math.max(start.year, end.year) <= Math.max(f.start, f.end),
      )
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
    const span = high - low + 1;
    const fine =
      !approximate &&
      !(proof && proof.expressions.some((e) => e.precision === "century")) &&
      expression.precision !== "century" &&
      row.granularity !== "century" &&
      span <= CHRONOLOGY_POLICY.maxDecadeSpanYears;
    trace.granularity = fine ? "decade" : "century";
    const candidates = engine.calendarCandidates(
      temporalYear(low),
      temporalYear(high),
    );
    const bins = candidates.flatMap((c) => {
      const d = c.term.historical_dates;
      if (!d || d.kind === "conventional_or_event_extent") return [];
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
    if (approximate)
      selected = bins.filter(
        (b) =>
          b.width >= 90 &&
          b.width <= 110 &&
          low - CHRONOLOGY_POLICY.approximateBoundaryBufferYears >= b.first &&
          high + CHRONOLOGY_POLICY.approximateBoundaryBufferYears <= b.last,
      );
    if (
      (expression.centuries && start.era === "CE") ||
      (start.era === "CE" && start.year % 100 === 0) ||
      (end.era === "CE" && end.year % 100 === 0)
    )
      trace.boundaryNotice =
        "Released CE bins use operational 00–99 boundaries (first CE bin 1–99), unlike conventional 01–00 centuries; released bounds and original scope are preserved.";
    trace.excludedIds = bins
      .filter((b) => !selected.includes(b))
      .map((b) => b.c.term.id);
    trace.mappedIds = selected.map((b) => b.c.term.id);
    if (!selected.length) {
      withhold(
        approximate
          ? "Approximate boundaries do not safely establish a released century bin"
          : "No approved calendar bin at the supported precision",
      );
      continue;
    }
    trace.status = "mapped";
    trace.reason = approximate
      ? "Approximate scope supports only a coarse bin with boundary margin; no exact endpoints asserted"
      : `Validated ${row.role} ${fine ? "narrow scope; approved decades where available, otherwise centuries" : "broad/coarse scope; decades excluded by granularity policy"}`;
    if (expression.qualifiedBoundaries)
      trace.reason +=
        "; qualified century boundaries retained without precise endpoint years";
    if (proof)
      trace.reason +=
        "; authoritative parent scope corroborated at the mapped granularity, without asserting additional exact endpoints";
    for (const b of selected)
      if (!decisions.some((d) => d.termId === b.c.term.id))
        decisions.push({
          termId: b.c.term.id,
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
 * plus dated prose) before deriving a bin. Repeated evidence of one year suffices. This never expands an event into calendar tags. */
export function mapSupportedPrincipalBins(
  raw: unknown,
  engine: VocabularyEngine,
  passages: readonly Passage[],
  title: string,
  frames: readonly PrincipalFrame[] = [],
): {
  decisions: Assessment[];
  warnings: string[];
  provenance: CalendarFallbackProof[];
} {
  const decisions: Assessment[] = [],
    provenance: CalendarFallbackProof[] = [];
  const stop = new Set(
    "during within chapter article study historical history research between before after with from into their this that world second first".split(
      " ",
    ),
  );
  const stems = [
    ...new Set(
      (
        title
          .normalize("NFKC")
          .toLowerCase()
          .match(/[\p{L}]{4,}/gu) ?? []
      )
        .filter((w) => !stop.has(w))
        .map((w) => w.slice(0, 5)),
    ),
  ];
  for (const value of Array.isArray(raw) ? raw : []) {
    const r = record(value);
    if (
      !r ||
      !!temporalClaimIssue(r) ||
      r.scopeCertainty === "uncertain" ||
      !substantiveTemporalRole(r.role) ||
      !(r.certainty === "confident" || r.scopeCertainty === "confident") ||
      typeof r.range !== "string" ||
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
      r.precision === "century" ||
      r.granularity === "century"
    )
      continue;
    const m =
      /^(\d{1,4})(?:\s*(?:–|—|-|to|bis)\s*(\d{1,4}))?(?:\s*(BCE|BC|CE|AD))?$/iu.exec(
        r.range.trim(),
      );
    if (!m) continue;
    const era = /^(?:BCE|BC)$/iu.test(m[3] ?? "") ? "BCE" : "CE";
    const a = Number(m[1]),
      b = Number(m[2] ?? m[1]),
      start = Math.min(a, b),
      end = Math.max(a, b);
    if (
      !start ||
      (!m[3] && start < 100) ||
      (era === "CE" && (a > b || end > 2099)) ||
      (era === "BCE" && a < b)
    )
      continue;
    if (!citations(r.evidence, passages, "chronology").valid) continue;
    const evidenceRefs: unknown[] = r.evidence;
    const cited = passages.filter((p) => evidenceRefs.includes(p.id));
    if (!investigatedChronology(r.role, cited)) continue;
    // Contents can establish a chapter's intended scope but cannot prove a bin
    // without independently dated substantive prose inside that scope.
    const anchors = cited.filter(
      (p) =>
        ["title", "abstract", "contents"].includes(p.kind) &&
        normalizeQuote(p.text).includes(normalizeQuote(r.range as string)),
    );
    const buckets = new Map<
      string,
      { refs: Set<string>; years: Set<number> }
    >();
    for (const p of passages) {
      if (
        !temporalEvidenceEligible(p) ||
        p.kind !== "body" ||
        p.text.length < 100 ||
        /^\d{1,3}\s+(?:for|see|on|cf\.)\b/iu.test(p.text)
      )
        continue;
      const prose = calendarSubjectText(p),
        folded = prose.normalize("NFKC").toLowerCase();
      const topic =
        stems.length >= 2 &&
        stems.filter((stem) => folded.includes(stem)).length >= 2;
      if (
        !topic &&
        !(anchors.length && evidenceRefs.includes(p.id)) &&
        !(evidenceRefs.includes(p.id) && explicitResearchArgument(p.text))
      )
        continue;
      for (const y of prose.matchAll(
        /\b(?:(BCE|BC|CE|AD)\s+)?(\d{1,4})(?:\s*(BCE|BC|CE|AD))?\b/giu,
      )) {
        const year = Number(y[2]),
          marker = y[3] ?? y[1];
        const localEra = marker ? (/^BC/iu.test(marker) ? "BCE" : "CE") : era;
        // A short number must be a locally era-qualified date, not a page,
        // chapter number, or an unrelated quantity inside a broad hypothesis.
        if (!year || (year < 100 && !marker)) continue;
        const clause = prose.slice(
          Math.max(
            prose.lastIndexOf(".", y.index),
            prose.lastIndexOf(";", y.index),
            prose.lastIndexOf("!", y.index),
          ) + 1,
          y.index + y[0].length,
        );
        if (
          localEra !== era ||
          year < start ||
          year > end ||
          /\b(?:background|incidental|brief comparison|later reception|published|publication|copyright|cited|citation|bibliograph\w*|source[- ]material|sources? dated|documents? dated|written in|printed in)\b|©/iu.test(
            clause,
          )
        )
          continue;
        if (
          r.role !== "secondary" &&
          frames.length &&
          !frames.some(
            (f) =>
              f.era === era &&
              year >= Math.min(f.start, f.end) &&
              year <= Math.max(f.start, f.end),
          )
        )
          continue;
        const candidates = engine
          .calendarCandidates({ year, era })
          .filter(
            (c) => c.term.historical_dates?.kind === "inclusive_calendar_bin",
          );
        // Prefer existing decades for short scope; older eras may offer only
        // centuries. Never synthesize bins or broaden to unobserved centuries.
        const decades = candidates.filter((c) => {
          const d = c.term.historical_dates!;
          return (
            d.kind === "inclusive_calendar_bin" &&
            Math.abs(d.end.year - d.start.year) + 1 <= 10
          );
        });
        const selected =
          end - start <= 50 && decades.length
            ? decades
            : candidates.filter((c) => {
                const d = c.term.historical_dates!;
                return (
                  d.kind === "inclusive_calendar_bin" &&
                  Math.abs(d.end.year - d.start.year) + 1 >= 90 &&
                  Math.abs(d.end.year - d.start.year) + 1 <= 110
                );
              });
        for (const c of selected) {
          const bucket = buckets.get(c.term.id) ?? {
            refs: new Set<string>(),
            years: new Set<number>(),
          };
          bucket.refs.add(p.id);
          bucket.years.add(year);
          buckets.set(c.term.id, bucket);
        }
      }
    }
    for (const [termId, bucket] of buckets) {
      if (
        decisions.some((d) => d.termId === termId) ||
        !(bucket.refs.size >= 2 || (anchors.length && bucket.refs.size >= 1))
      )
        continue;
      const refs = [
        ...new Set([...bucket.refs, ...anchors.map((p) => p.id)]),
      ].slice(0, 4);
      const checked = citations(refs, passages, "chronology");
      if (!checked.valid || !checked.sufficient) continue;
      const uncertainty =
        "Only independently observed calendar coverage is established; exact interval endpoints and additional bins remain unverified.";
      decisions.push({
        termId,
        status: "direct",
        rationale: `Verified ${r.role} calendar bin from substantive dated evidence within proposed scope ${r.range}. ${uncertainty}`,
        evidence: checked.evidence,
      });
      provenance.push({
        basis:
          r.role === "secondary" ? "secondary_analysis" : "principal_analysis",
        source: r.range,
        refs,
        observations: [...bucket.years].map(String),
        termIds: [termId],
        uncertainty,
      });
    }
  }
  return { decisions, warnings: [], provenance };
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
      typeof r.range !== "string" ||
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
      r.precision === "century" ||
      r.granularity === "century" ||
      !citations(r.evidence, passages, "chronology").valid
    )
      continue;
    const refs = r.evidence.filter((v): v is string => typeof v === "string"),
      obs = observe(refs, r.role !== "secondary");
    if (
      !investigatedChronology(
        r.role,
        passages.filter((p) => refs.includes(p.id)),
      )
    )
      continue;
    const m = /^(\d{3,4})s(?:\s*(?:CE|AD))?$/u.exec(r.range.trim());
    // A coarse claim must itself occur literally; fabricated decade hypotheses
    // and exact ranges already handled by the primary mapper are not rescued.
    if (
      !m ||
      !refs.some((ref) =>
        passages.some(
          (p) =>
            p.id === ref && subjectDateText(p.text).includes(r.range as string),
        ),
      )
    )
      continue;
    const decade = Number(m[1]);
    if (decade % 10 !== 0) continue;
    if (decade % 100 !== 0)
      propose(
        r.role === "secondary" ? "secondary_analysis" : "principal_analysis",
        r.range,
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
        r.range,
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
    const m =
      /^(\d{1,4})\s*(BCE|BC|CE|AD)?\s*[–-]\s*(\d{1,4})\s*(BCE|BC|CE|AD)(?:\s*\([^)]*\))?$/iu.exec(
        dates.display,
      );
    if (!m) continue;
    const signed = (year: number, era: string) =>
      /^BC/iu.test(era) ? -year : year;
    const a = signed(Number(m[1]), m[2] ?? m[4]!),
      b = signed(Number(m[3]), m[4]!);
    const lo = Math.min(a, b),
      hi = Math.max(a, b);
    const obs = observe(proof.evidence).filter((o) => {
      const start = signed(o.start, o.era),
        end = signed(o.end, o.era);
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
