import type { HistoricalYear } from "../vocabulary/types.ts";
import { record } from "../llm/client.ts";
import { principalPassage, type Passage } from "./evidence.ts";

export const CHRONOLOGY_POLICY = Object.freeze({
  maxDecadeSpanYears: 50,
  approximateBoundaryBufferYears: 10,
});
export const TEMPORAL_ROLES = [
  "principal",
  "secondary",
  "historiographical",
  "reception",
  "background",
  "contextual",
  "incidental",
  "publication",
  "uncertain",
] as const;
export type TemporalRole = (typeof TEMPORAL_ROLES)[number];
export interface TemporalExpression {
  start?: HistoricalYear;
  end?: HistoricalYear;
  precision: "year" | "decade" | "century" | "approximate" | "open";
  /** Explicit century numbers, not inferred centuries between isolated dates. */
  centuries?: number[];
  centuryEra?: "CE" | "BCE";
  qualifiedBoundaries?: boolean;
}
export interface TemporalScopeTrace {
  expression: string;
  role: string;
  status: "mapped" | "withheld" | "excluded";
  reason: string;
  precision?: TemporalExpression["precision"];
  start?: HistoricalYear;
  end?: HistoricalYear;
  continuity?: string;
  certainty?: string;
  scopeCertainty?: string;
  basis?: string;
  boundary?: string;
  namedPeriodIds?: string[];
  granularity?: "decade" | "century" | "open";
  evidenceRefs: string[];
  provenance: { ref: string; relationship: string; attachment?: string }[];
  mappedIds: string[];
  excludedIds: string[];
  boundaryNotice?: string;
}
/** Monotonic ordinal used for interval arithmetic; the historical inputs never
 * contain year zero. Adjacent 1 BCE and 1 CE remain one year apart. */
export const temporalOrdinal = (y: HistoricalYear) =>
  y.era === "BCE" ? 1 - y.year : y.year;
export function temporalYear(ordinal: number): HistoricalYear {
  return ordinal <= 0
    ? { year: 1 - ordinal, era: "BCE" }
    : { year: ordinal, era: "CE" };
}
const eraOf = (value: string) =>
  /^(?:BC|v\.)/iu.test(value) ? ("BCE" as const) : ("CE" as const);
const ordinals = [
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
  "tenth",
  "eleventh",
  "twelfth",
  "thirteenth",
  "fourteenth",
  "fifteenth",
  "sixteenth",
  "seventeenth",
  "eighteenth",
  "nineteenth",
  "twentieth",
  "twenty-first",
];
const ordinalNumber = (v: string) =>
  /^\d/u.test(v)
    ? Number(v.match(/^\d+/u)![0])
    : ordinals.indexOf(v.toLowerCase()) + 1;

const germanOrdinals = [
  "erst",
  "zweit",
  "dritt",
  "viert",
  "fünft",
  "sechst",
  "siebt",
  "acht",
  "neunt",
  "zehnt",
  "elft",
  "zwölft",
  "dreizehnt",
  "vierzehnt",
  "fünfzehnt",
  "sechzehnt",
  "siebzehnt",
  "achtzehnt",
  "neunzehnt",
  "zwanzigst",
  "einundzwanzigst",
];
function temporalText(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/gu, " ")
    .replace(
      new RegExp(`\\b(${germanOrdinals.join("|")})(?:e[nmrs]?|en)\\b`, "giu"),
      (_m, stem: string) =>
        `${germanOrdinals.indexOf(stem.toLowerCase()) + 1}.`,
    );
}
/** Recognize explicit intervals/centuries in eligible scope prose. Never combine
 * isolated years or derive a named period's boundaries. */
export function temporalScopeExpressions(value: string): TemporalExpression[] {
  let text = temporalText(value);
  const ordinal = `(?:\\d{1,2}(?:st|nd|rd|th|\\.)?|${ordinals.join("|")})`;
  const era = "(?:BCE|BC|CE|AD|v\\.\\s*Chr\\.?|n\\.\\s*Chr\\.?)";
  const expressions: TemporalExpression[] = [];
  // Explicit duration and anchor, not an inferred earliest/latest date span.
  text = text.replace(
    new RegExp(
      `\\b(?:half (?:a )?millennium|five centuries) before (?:the )?(${ordinal}) century\\b`,
      "giu",
    ),
    (whole, ordinal: string) => {
      const anchor = ordinalNumber(ordinal);
      if (anchor > 5) {
        const parsed = parseTemporalExpression(
          `${anchor - 5}th through ${anchor - 1}th centuries`,
        );
        if (parsed) expressions.push(parsed);
      }
      return " ".repeat(whole.length);
    },
  );
  // A century used only as an open boundary is not itself covered.
  text = text.replace(
    new RegExp(
      `\\b(?:before|after|since|until) (?:the )?${ordinal} century\\b`,
      "giu",
    ),
    " ",
  );
  text = text
    .replace(
      /\b(?:early|mid|middle|late|beginning of|end of)\s*[- ]?\s*(?:the\s+)?(?=[\w-]+ century)/giu,
      "",
    )
    .replace(/\b(?:to|through) the /giu, (v) => v.replace("the ", ""));
  const patterns = [
    `(?:c\\.|ca\\.|circa|about|approximately|um|etwa|ungefähr)?\\s*\\b\\d{1,4}(?:s|er(?: Jahre)?)?(?:\\s*${era})?\\s*(?:–|—|-|to|through|bis)\\s*\\d{1,4}(?:s|er(?: Jahre)?)?(?:\\s*${era})?\\b`,
    `${ordinal}(?:\\s*(?:century|Jahrhundert)?\\s*(?:–|—|-|to|through|bis|and|und)\\s*${ordinal})?\\s*(?:centuries|century|Jahrhunderte|Jahrhundert)(?:\\s*${era})?`,
  ];
  expressions.push(
    ...patterns.flatMap((pattern) =>
      [...text.matchAll(new RegExp(pattern, "giu"))].flatMap((m) => {
        const parsed = parseTemporalExpression(m[0]);
        return parsed ? [parsed] : [];
      }),
    ),
  );
  return expressions;
}

/** Parse what was actually expressed, using conventional century expressions.
 * Mapping continues to use the released vocabulary's explicitly bounded bins. */
export function parseTemporalExpression(
  value: string,
): TemporalExpression | undefined {
  let text = temporalText(value);
  const annotated = /^([^()]+)\s+\(([^()]*)\)$/u.exec(text);
  if (annotated) {
    const base = parseTemporalExpression(annotated[1]!);
    if (
      base?.centuries &&
      temporalScopeExpressions(annotated[2]!).some(
        (p) =>
          JSON.stringify(p.centuries) === JSON.stringify(base.centuries) &&
          p.centuryEra === base.centuryEra,
      )
    )
      return { ...base, qualifiedBoundaries: true };
    return;
  }

  const approximateMarker =
    /(?:^|(?<=[\s–—-]))(?:c\.|ca\.|circa|about|approximately|approx\.?|um|etwa|ungefähr)\s*/giu;
  const approximate = approximateMarker.test(text);
  text = text.replace(approximateMarker, " ").trim();
  text = text.replace(/^(?:AD|CE)\s+(.+)$/iu, "$1 CE");
  const marker = "BCE|BC|CE|AD|v\\.\\s*Chr\\.?|n\\.\\s*Chr\\.?";
  const year = (n: string, e: string): HistoricalYear | undefined => {
    const number = Number(n);
    return Number.isSafeInteger(number) && number > 0 && number <= 9999
      ? { year: number, era: eraOf(e) }
      : undefined;
  };
  const open = new RegExp(
    `^(since|after|before|until|from)\\s+(\\d{1,4})(?:\\s*(${marker}))?$`,
    "iu",
  ).exec(text);
  if (open) {
    if (!open[3] && Number(open[2]) < 100) return;
    const date = year(open[2]!, open[3] ?? "CE");
    if (!date) return;
    const left = /^(?:since|after|from)$/iu.test(open[1]!);
    const exclusive = /^(?:after|before)$/iu.test(open[1]!);
    const boundary = exclusive
      ? temporalYear(temporalOrdinal(date) + (left ? 1 : -1))
      : date;
    return {
      ...(left ? { start: boundary } : { end: boundary }),
      precision: "open",
    };
  }
  const ordinal = `(?:\\d{1,2}(?:st|nd|rd|th|\\.)?|${ordinals.join("|")})`;
  // Qualified boundaries nominate century labels, never invented mid/late years.
  const qualified =
    /centur|Jahrhundert/iu.test(text) &&
    /\b(?:early|mid|middle|late|beginning of|end of)\b/iu.test(text);
  if (qualified)
    text = text
      .replace(
        /\b(?:early|mid|middle|late|beginning of|end of)\s*[- ]?\s*(?:the\s+)?/giu,
        "",
      )
      .replace(/\b(?:to|through) the /giu, (v) => v.replace("the ", ""));
  const century = new RegExp(
    `^(${ordinal})(?:\\s*(?:century|Jahrhundert)?\\s*(–|—|-|to|through|bis|and|und)\\s*(${ordinal}))?\\s*(?:century|centuries|Jahrhundert(?:e)?)\\s*(${marker})?$`,
    "iu",
  ).exec(text);
  if (century) {
    const a = ordinalNumber(century[1]!),
      b = ordinalNumber(century[3] ?? century[1]!);
    const era = eraOf(century[4] ?? "CE");
    if (!a || !b || a > 50 || b > 50 || (era === "CE" ? a > b : a < b)) return;
    const centuries = /^(?:and|und)$/iu.test(century[2] ?? "")
      ? [...new Set([a, b])]
      : Array.from({ length: Math.abs(b - a) + 1 }, (_, i) =>
          era === "CE" ? a + i : a - i,
        );
    return {
      start: { year: era === "CE" ? (a - 1) * 100 + 1 : a * 100, era },
      end: { year: era === "CE" ? b * 100 : (b - 1) * 100 + 1, era },
      precision: approximate ? "approximate" : "century",
      centuries,
      centuryEra: era,
      ...(qualified || approximate ? { qualifiedBoundaries: true } : {}),
    };
  }
  const hundredRange =
    /^(\d{3,4})s\s*(?:–|—|-|to|through)\s*(\d{3,4})s(?:\s*(CE|AD))?$/iu.exec(
      text,
    );
  if (
    hundredRange &&
    Number(hundredRange[1]) % 100 === 0 &&
    Number(hundredRange[2]) % 100 === 0 &&
    Number(hundredRange[2]) > Number(hundredRange[1])
  ) {
    return parseTemporalExpression(
      `${Math.floor(Number(hundredRange[1]) / 100) + 1}th through ${Math.floor(Number(hundredRange[2]) / 100) + 1}th centuries CE`,
    );
  }
  const decadeRange = new RegExp(
    `^(\\d{3,4})(?:s|er(?: Jahre)?)\\s*(?:–|—|-|to|through|bis)\\s*(\\d{3,4})(?:s|er(?: Jahre)?)(?:\\s*(${marker}))?$`,
    "iu",
  ).exec(text);
  if (decadeRange) {
    const a = Number(decadeRange[1]),
      b = Number(decadeRange[2]);
    if (
      !a ||
      a % 10 ||
      b % 10 ||
      a > b ||
      b > 9990 ||
      eraOf(decadeRange[3] ?? "CE") !== "CE"
    )
      return;
    return {
      start: { year: a, era: "CE" },
      end: { year: b + 9, era: "CE" },
      precision: approximate ? "approximate" : "decade",
    };
  }
  const decade = new RegExp(
    `^(\\d{3,4})(?:s|er(?: Jahre)?)(?:\\s*(${marker}))?$`,
    "iu",
  ).exec(text);
  if (decade) {
    const n = Number(decade[1]);
    // BCE decade expressions are ambiguous across dating conventions. Use
    // explicit BCE year intervals instead; no BCE decade IDs exist in release.
    if (!n || n % 10 || eraOf(decade[2] ?? "CE") !== "CE") return;
    return {
      start: { year: n, era: "CE" },
      end: { year: n + 9, era: "CE" },
      precision: approximate ? "approximate" : "decade",
    };
  }
  const interval = new RegExp(
    `^(\\d{1,4})\\s*(${marker})?\\s*(?:–|—|-|to|through|bis)\\s*(\\d{1,4})\\s*(${marker})?$`,
    "iu",
  ).exec(text);
  if (interval) {
    if (
      !interval[2] &&
      !interval[4] &&
      Math.min(Number(interval[1]), Number(interval[3])) < 100
    )
      return;
    const start = year(interval[1]!, interval[2] ?? interval[4] ?? "CE"),
      end = year(interval[3]!, interval[4] ?? interval[2] ?? "CE");
    if (!start || !end || temporalOrdinal(start) > temporalOrdinal(end)) return;
    return { start, end, precision: approximate ? "approximate" : "year" };
  }
  const point = new RegExp(`^(\\d{1,4})(?:\\s*(${marker}))?$`, "iu").exec(text);
  if (point) {
    if (!point[2] && Number(point[1]) < 100) return;
    const date = year(point[1]!, point[2] ?? "CE");
    if (date)
      return {
        start: date,
        end: date,
        precision: approximate ? "approximate" : "year",
      };
  }
  return;
}

/** Shared shape gate for the mapper and its existing observed-bin fallbacks. */
export function temporalClaimIssue(value: unknown): string | undefined {
  const r = record(value);
  if (
    !r ||
    typeof r.range !== "string" ||
    !r.range.trim() ||
    r.range.length > 160 ||
    !Array.isArray(r.evidence) ||
    !r.evidence.length ||
    r.evidence.length > 32 ||
    !r.evidence.every((v) => typeof v === "string") ||
    new Set(r.evidence).size !== r.evidence.length
  )
    return "Malformed temporal claim or evidence references";
  if (
    r.calendar !== undefined &&
    r.calendar !== null &&
    !emptyCentury(r.calendar) &&
    !structuredCentury(r.calendar)
  )
    return "Malformed structured century values";
  if (!TEMPORAL_ROLES.includes(r.role as TemporalRole))
    return "Invalid temporal significance";
  for (const [key, allowed] of [
    ["basis", ["literal", "synthesized"]],
    ["certainty", ["confident", "uncertain"]],
    ["scopeCertainty", ["confident", "uncertain"]],
    ["precision", ["year", "decade", "century", "approximate", "open"]],
    ["continuity", ["continuous", "discontinuous", "point", "unknown"]],
    ["granularity", ["auto", "decade", "century"]],
    ["boundary", ["inclusive", "exclusive"]],
  ] as const)
    if (r[key] !== undefined && !allowed.includes(r[key] as never))
      return `Invalid temporal ${key}`;
  if (
    r.namedPeriodIds !== undefined &&
    (!Array.isArray(r.namedPeriodIds) ||
      !r.namedPeriodIds.every((id) => typeof id === "string"))
  )
    return "Malformed named-period IDs";
  if (
    r.rationale !== undefined &&
    (typeof r.rationale !== "string" || !r.rationale.trim())
  )
    return "Missing temporal rationale";
  return;
}
export function substantiveTemporalRole(role: unknown): boolean {
  return ["principal", "secondary", "historiographical", "reception"].includes(
    String(role),
  );
}
export function temporalEvidenceEligible(p: Passage): boolean {
  return (
    !p.publicationForm &&
    p.kind !== "item-type" &&
    p.source?.retrievalEligible !== false &&
    (!p.source || p.source.attribution === "parent_publication") &&
    (principalPassage(p) || !!p.source?.parentScope) &&
    !/\b(?:references|bibliography|bibliographie|footnotes|endnotes|works cited)\b/iu.test(
      `${p.section ?? ""} ${p.location}`,
    ) &&
    !/^(?:references|bibliograph\w*|contributors|author biography|footnotes|endnotes)\b/iu.test(
      p.text.trim(),
    ) &&
    !/^\d{1,3}[.)]?\s+(?!(?:BCE|BC|CE|AD)\b)[\p{L}]/iu.test(p.text)
  );
}

export interface ChronologySummary {
  status:
    | "unsupported"
    | "classified"
    | "partial"
    | "insufficient_evidence"
    | "not_applicable"
    | "not_fully_evaluated";
  validatedScopes: number;
  withheldScopes: number;
  mappedCalendarIds: string[];
  granularityExclusions: number;
  boundaryNotices: number;
}
export const TEMPORAL_SCOPE_INSTRUCTION =
  "Establish parent-publication historical subjectRanges in this existing request. For each range return {range,calendar:{startCentury:integer,endCentury:integer,era:CE|BCE|not_applicable,startBoundary:whole|early|mid|late|end,endBoundary:whole|early|mid|late|end},role:principal|secondary|historiographical|reception|background|contextual|incidental|publication|uncertain,basis:literal|synthesized,certainty:confident|uncertain,scopeCertainty:confident|uncertain,precision:year|decade|century|approximate|open,continuity:continuous|discontinuous|point|unknown,granularity:auto|decade|century,boundary:inclusive|exclusive,namedPeriodIds:[],rationale,evidence:[offered ref]}. Prefer calendar integer century and era values for century scope, with range as a short human-readable description. For year/decade/open scope, set calendar.startCentury and calendar.endCentury to 0, era to not_applicable and both boundaries to whole; these are unused fields, not a historical year zero. Century qualifiers never assert precise years. Use at most 32 offered evidence references. Use actual era-qualified years, ranges, literal century/decade expressions, circa dates or open expressions (since/after/before/until); never invent endpoints from named periods, events or publication dates. Separate disjoint intervals. Continuous treatment needs explicit source scope, not earliest/latest mentions. Scope certainty concerns substantive investigation; endpoint certainty is separate. Principal/secondary/historiographical/reception are assignable only when independently investigated; the history of scholarship or reception must itself be the object of study. Broad surveys use centuries; narrow intervals up to 50 years may use approved decades, while independently substantial subperiods of broad surveys require separate ranges. Approximate boundaries permit only conservative coarse mapping; open scopes retain uncertainty without extending to the present. Report strong named historical periods with canonical IDs and cited contextual evidence; date overlap never establishes a named period or its full conventional duration. Software maps validated calendar scope deterministically; do not reject already verified calendar bins because they need no independent term-level review. Publication metadata dates, reviewer dates, bibliographies, contributor biographies and contextual comparisons do not establish subject chronology. Use only offered evidence references.";

/** Structured values use conventional century labels, not precise boundary years. */
function structuredCentury(value: unknown): TemporalExpression | undefined {
  const c = record(value);
  if (
    !c ||
    !["CE", "BCE"].includes(String(c.era)) ||
    !Number.isInteger(c.startCentury) ||
    !Number.isInteger(c.endCentury)
  )
    return;
  if (
    ![c.startBoundary, c.endBoundary].every((v) =>
      ["whole", "early", "mid", "late", "end"].includes(String(v)),
    )
  )
    return;
  const parsed = parseTemporalExpression(
    `${c.startCentury}th through ${c.endCentury}th centuries ${c.era}`,
  );
  return parsed
    ? {
        ...parsed,
        qualifiedBoundaries:
          c.startBoundary !== "whole" || c.endBoundary !== "whole",
      }
    : undefined;
}
export function parseTemporalClaim(
  row: Record<string, unknown>,
): TemporalExpression | undefined {
  const literal =
    typeof row.range === "string"
      ? parseTemporalExpression(row.range)
      : undefined;
  if (
    row.calendar === undefined ||
    row.calendar === null ||
    emptyCentury(row.calendar)
  )
    return literal;
  const structured = structuredCentury(row.calendar);
  if (
    !structured ||
    (literal &&
      (JSON.stringify(literal.centuries) !==
        JSON.stringify(structured.centuries) ||
        literal.centuryEra !== structured.centuryEra))
  )
    return;
  return structured;
}

function emptyCentury(value: unknown): boolean {
  const c = record(value);
  return (
    !!c &&
    c.startCentury === 0 &&
    c.endCentury === 0 &&
    c.era === "not_applicable" &&
    c.startBoundary === "whole" &&
    c.endBoundary === "whole"
  );
}
