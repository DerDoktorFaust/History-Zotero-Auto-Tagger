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
  partial?: boolean;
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
export const temporalSpanYears = (start: HistoricalYear, end: HistoricalYear) =>
  temporalOrdinal(end) - temporalOrdinal(start) + 1;

/** Unicode decimal digits have defined values. Private-use glyphs are
 * font-specific. Mask affected tokens in the parsing view and keep the original evidence. */
export function normalizeTemporalNumerals(text: string): string {
  return text
    .replace(/\p{Decimal_Number}+/gu, (sequence) =>
      Array.from(sequence, (digit) => {
        const code = digit.codePointAt(0)!;
        if (code >= 0x30 && code <= 0x39) return digit;
        let first = code;
        while (/\p{Decimal_Number}/u.test(String.fromCodePoint(first - 1)))
          first--;
        return String((code - first) % 10);
      }).join(""),
    )
    .replace(
      /[\p{Decimal_Number}\p{Co}]*\p{Co}[\p{Decimal_Number}\p{Co}]*/gu,
      "�",
    );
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
  return normalizeTemporalNumerals(value)
    .normalize("NFKC")
    .trim()
    .replace(/\s+/gu, " ")
    .replace(
      new RegExp(`\\b(${germanOrdinals.join("|")})(?:e[nmrs]?|en)\\b`, "giu"),
      (_m, stem: string) =>
        `${germanOrdinals.indexOf(stem.toLowerCase()) + 1}.`,
    );
}
/** Keep title offsets so the caller can distinguish scope from references.
 * Consume a whole range before considering individual years. */
export function titleTemporalExpressions(value: string) {
  const ordinal = "(?:\\d{1,2}(?:st|nd|rd|th|\\.)?|" + ordinals.join("|") + ")";
  const era = "(?:BCE|BC|CE|AD|v\\.\\s*Chr\\.?|n\\.\\s*Chr\\.?)";
  const approx =
    "(?:(?:c\\.|ca\\.|circa|about|approximately|around|roughly|approx\\.?|um|etwa|ungefähr)\\s+)?";
  const separator = "(?:–|—|-|to|through|bis)";
  const endpoint = approx + "\\d{1,4}(?:s|er(?: Jahre)?)?(?:\\s*" + era + ")?";
  const year = approx + "\\p{Decimal_Number}{1,4}(?:\\s*" + era + ")?";
  const present = "(?:(?:the\\s+)?present(?:\\s+day)?|today)";
  const relativeEnd =
    "(?:\\s*\\p{Pd}\\s*" +
    present +
    "|\\s+to\\s+" +
    present +
    "|\\s+bis\\s+(?:heute|zur\\s+Gegenwart))";
  const relative = new RegExp(
    "(?<![\\p{L}\\p{N}\\p{Co}])(?:(?:since|seit)\\s+(" +
      year +
      ")|(?:(?:from|von|ab)\\s+)?(" +
      year +
      ")" +
      relativeEnd +
      ")(?![\\p{L}\\p{N}\\p{Co}])",
    "giu",
  );
  const relativeMatches = [...value.matchAll(relative)];
  // Mask the entire construction before trying the ordinary date matcher.
  // A malformed relative interval must not reappear as a standalone year.
  const text = temporalText(
    value.replace(relative, (match) => " ".repeat(match.length)),
  );
  const century = "(?:century|centuries|Jahrhundert(?:e)?)";
  const qualifier = "(?:(?:early|mid|middle|late)[- ]+(?:the\\s+)?)?";
  const unit = qualifier + ordinal;
  const patterns = [
    approx +
      unit +
      "(?:\\s*(?:" +
      century +
      ")?\\s*(?:" +
      separator +
      "|and|und)\\s*(?:the\\s+)?" +
      unit +
      ")?\\s+" +
      century +
      "(?:\\s*" +
      era +
      ")?",
    "(?:between|zwischen)\\s+" + endpoint + "\\s+(?:and|und)\\s+" + endpoint,
    endpoint + "\\s*" + separator + "\\s*" + endpoint,
    approx +
      "(?:\\d{3,4}(?:s|er(?: Jahre)?)|\\d{3,4}(?:\\s*" +
      era +
      ")?|\\d{1,2}\\s*" +
      era +
      ")",
  ];
  const numericMatches = [
    ...text.matchAll(
      new RegExp(
        "(?<![\\p{L}\\p{N}])(?:" + patterns.join("|") + ")(?![\\p{L}\\p{N}])",
        "giu",
      ),
    ),
  ].flatMap((hit) => {
    const literal = hit[0];
    const prefix = text.slice(0, hit.index);
    const suffix = text.slice(hit.index + literal.length);
    const between = /^(?:between|zwischen)\s+/iu;
    const expression = parseTemporalExpression(
      between.test(literal)
        ? literal.replace(between, "").replace(/\s+(?:and|und)\s+/iu, "–")
        : literal.replace(/\b(?:and|und|to|through) the /giu, (word) =>
            word.replace(/ the /iu, " "),
          ),
    );
    return expression
      ? [
          {
            literal,
            prefix,
            suffix,
            expression,
            relativeToPublication: false,
          },
        ]
      : [];
  });
  return [
    ...relativeMatches.flatMap((hit) => {
      const literal = hit[0];
      const expression = parseTemporalExpression((hit[1] ?? hit[2])!);
      return expression
        ? [
            {
              literal,
              prefix: value.slice(0, hit.index),
              suffix: value.slice(hit.index + literal.length),
              expression,
              relativeToPublication: true,
            },
          ]
        : [];
    }),
    ...numericMatches,
  ];
}

/** Zotero dates can be free text. Accept a single unqualified bibliographic
 * year, or a conventional date that supplies one unambiguous year. */
export function titlePublicationYear(
  value: string,
): HistoricalYear | undefined {
  const date = normalizeTemporalNumerals(value).trim().normalize("NFKC");
  const year = "(\\d{4})";
  const month = "(?:0?[1-9]|1[0-2])";
  const day = "(?:0?[1-9]|[12]\\d|3[01])";
  const monthName =
    "(?:Jan(?:uary|uar)?|Feb(?:ruary|ruar)?|Mar(?:ch)?|März|Apr(?:il)?|May|Mai|Jun(?:e|i)?|Jul(?:y|i)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Okt(?:ober)?|Nov(?:ember)?|Dec(?:ember)?|Dez(?:ember)?)\\.?";
  const patterns = [
    year + "(?:-" + month + "(?:-" + day + ")?)?",
    day + "[./]" + month + "[./]" + year,
    month + "/" + day + "/" + year,
    "(?:" + day + "\\.?\\s+)?" + monthName + "\\s+" + year,
    monthName + "\\s+" + day + ",?\\s+" + year,
  ];
  for (const pattern of patterns) {
    const match = new RegExp("^" + pattern + "$", "iu").exec(date);
    if (!match) continue;
    const parsed = Number(match[1]);
    if (parsed >= 1000 && parsed <= 2099) return { era: "CE", year: parsed };
  }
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
  const approximation =
    "(?:(?:c\\.|ca\\.|circa|about|approximately|around|roughly|approx\\.?|um|etwa|ungefähr)\\s*)?";
  const endpoint = `${approximation}\\b\\d{1,4}(?:s|er(?: Jahre)?)?(?:\\s*${era})?\\b`;
  const patterns = [
    `${endpoint}\\s*(?:–|—|-|to|through|bis)\\s*${endpoint}`,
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
  for (const m of text.matchAll(
    /(?<![\p{L}\p{N}])(?:[1-9]\d{2,3}s|[1-9]\d{2,3}er(?: Jahre)?)(?![\p{L}\p{N}])/giu,
  )) {
    // The surrounding era and ranges are handled by the interval extractor.
    // A decade in a sentence is a separate point of evidence only when it
    // isn't part of a larger range or followed by a BCE marker.
    const before = text.slice(0, m.index);
    const after = text.slice(m.index + m[0].length);
    if (
      /(?:–|—|-|\b(?:to|through|bis))\s*$/iu.test(before) ||
      /^\s*(?:–|—|-|BCE?\b|v\.\s*Chr|to\b|through\b|bis\b)/iu.test(after)
    )
      continue;
    const parsed = parseTemporalExpression(m[0]);
    if (parsed) expressions.push(parsed);
  }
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
    /(?:^|(?<=[\s–—-]))(?:c\.|ca\.|circa|about|approximately|around|roughly|approx\.?|um|etwa|ungefähr)\s*/giu;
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
  const mixed =
    /^(\d{3,4})(s|er(?: Jahre)?)?\s*(?:–|—|-|to|through|bis)\s*(\d{3,4})(s|er(?: Jahre)?)?(?:\s*(CE|AD))?$/iu.exec(
      text,
    );
  if (mixed && Boolean(mixed[2]) !== Boolean(mixed[4])) {
    const left = Number(mixed[1]);
    const right = Number(mixed[3]);
    if (
      !left ||
      !right ||
      left > right ||
      (mixed[2] && left % 10 !== 0) ||
      (mixed[4] && right % 10 !== 0)
    )
      return;
    return {
      start: { year: left, era: "CE" },
      end: { year: right + (mixed[4] ? 9 : 0), era: "CE" },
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
    (r.version === undefined &&
      (typeof r.range !== "string" ||
        !r.range.trim() ||
        r.range.length > 160)) ||
    !Array.isArray(r.evidence) ||
    !r.evidence.length ||
    r.evidence.length > 32 ||
    !r.evidence.every((v) => typeof v === "string") ||
    new Set(r.evidence).size !== r.evidence.length
  )
    return "Malformed temporal claim or evidence references";
  if (r.version !== undefined) {
    if (r.version !== 2) return "Unsupported temporal contract version";
    if (
      typeof r.subject !== "string" ||
      !r.subject.trim() ||
      r.subject.length > 160 ||
      !parseTemporalEndpoint(r.start) ||
      !parseTemporalEndpoint(r.end) ||
      [
        "basis",
        "certainty",
        "scopeCertainty",
        "continuity",
        "boundary",
        "namedPeriodIds",
        "rationale",
      ].some((key) => r[key] === undefined) ||
      r.precision !== undefined ||
      r.range !== undefined ||
      r.calendar !== undefined ||
      r.granularity !== undefined
    )
      return "Malformed version 2 temporal claim or endpoint";
  }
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
  "Return historical subjectRanges using temporal contract version 2. Give each row a short subject label, start and end as {unit:year|decade|century|unknown,value:integer,era:CE|BCE|unknown,qualifier:whole|early|mid|late|end|approximate}, role, basis, certainty, scopeCertainty, continuity, boundary, namedPeriodIds, a brief rationale, and offered evidence refs. Use the first year for a CE decade (1930 for the 1930s) and the ordinal for a century (20 for the twentieth century). A point repeats its endpoint. For an open or unverified endpoint use {unit:unknown,value:0,era:unknown,qualifier:whole}. Never use a historical year zero. Put dates in endpoint fields and let software derive precision and granularity. Separate disjoint intervals and independently investigated chapters or subperiods. Continuous coverage requires explicit scope evidence. A date list, publication date, bibliography, contextual comparison, or conventional period extent does not establish coverage. A well-supported century can be stated even if exact years are uncertain. Use substantive authorial scope and dated research excerpts to distinguish investigated periods from background. Named periods still need cited evidence; never invent their endpoints. Cite a short list of refs from temporalEvidenceRefs and preserve uncertain or open boundaries without extending them to the present.";

export const TEMPORAL_ENDPOINT_QUALIFIERS = [
  "whole",
  "early",
  "mid",
  "late",
  "end",
  "approximate",
] as const;
type TemporalEndpoint =
  | { unit: "unknown" }
  | {
      unit: "year" | "decade" | "century";
      value: number;
      era: HistoricalYear["era"];
      qualifier: (typeof TEMPORAL_ENDPOINT_QUALIFIERS)[number];
    };

function parseTemporalEndpoint(value: unknown): TemporalEndpoint | undefined {
  const e = record(value);
  if (!e) return;
  if (e.unit === "unknown")
    return e.value === 0 && e.era === "unknown" && e.qualifier === "whole"
      ? { unit: "unknown" }
      : undefined;
  if (
    (e.unit !== "year" && e.unit !== "decade" && e.unit !== "century") ||
    (e.era !== "CE" && e.era !== "BCE") ||
    typeof e.value !== "number" ||
    !Number.isSafeInteger(e.value) ||
    e.value < 1 ||
    e.value > (e.unit === "century" ? 50 : 9999) ||
    !TEMPORAL_ENDPOINT_QUALIFIERS.includes(
      e.qualifier as (typeof TEMPORAL_ENDPOINT_QUALIFIERS)[number],
    )
  )
    return;
  if (e.unit === "decade" && (e.era !== "CE" || e.value % 10 !== 0)) return;
  return {
    unit: e.unit,
    value: e.value,
    era: e.era,
    qualifier: e.qualifier as (typeof TEMPORAL_ENDPOINT_QUALIFIERS)[number],
  };
}

function endpointBound(
  endpoint: TemporalEndpoint,
  start: boolean,
): HistoricalYear | undefined {
  if (endpoint.unit === "unknown") return;
  const { unit, value, era } = endpoint;
  const year =
    unit === "year"
      ? value
      : unit === "decade"
        ? value + (start ? 0 : 9)
        : era === "CE"
          ? start
            ? (value - 1) * 100 + 1
            : value * 100
          : start
            ? value * 100
            : (value - 1) * 100 + 1;
  return { year, era };
}

function parseVersionedTemporalClaim(
  row: Record<string, unknown>,
): TemporalExpression | undefined {
  const a = parseTemporalEndpoint(row.start);
  const b = parseTemporalEndpoint(row.end);
  if (!a || !b) return;
  const start = endpointBound(a, true);
  const end = endpointBound(b, false);
  if (!start && !end) return;
  if (!start || !end) {
    const line = start ?? end!;
    const bound =
      row.boundary === "exclusive"
        ? temporalYear(temporalOrdinal(line) + (start ? 1 : -1))
        : line;
    return {
      ...(start ? { start: bound } : { end: bound }),
      precision: "open",
      qualifiedBoundaries: [a, b].some(
        (e) =>
          e.unit !== "unknown" &&
          (e.unit !== "year" || e.qualifier !== "whole"),
      ),
    };
  }
  if (temporalOrdinal(start) > temporalOrdinal(end)) return;
  if (a.unit === "century" && b.unit === "century" && a.era === b.era)
    return {
      start,
      end,
      precision: "century",
      centuryEra: a.era,
      centuries: Array.from(
        { length: Math.abs(b.value - a.value) + 1 },
        (_, i) => (a.era === "CE" ? a.value + i : a.value - i),
      ),
      qualifiedBoundaries: a.qualifier !== "whole" || b.qualifier !== "whole",
    };
  if (a.unit === "unknown" || b.unit === "unknown") return;
  const qualified = a.qualifier !== "whole" || b.qualifier !== "whole";
  return {
    start,
    end,
    precision:
      qualified || a.unit === "century" || b.unit === "century"
        ? "approximate"
        : a.unit === "decade" || b.unit === "decade"
          ? "decade"
          : "year",
    qualifiedBoundaries: qualified,
  };
}

export function temporalClaimLabel(row: Record<string, unknown>): string {
  if (row.version !== 2)
    return typeof row.range === "string"
      ? row.range.slice(0, 160)
      : "Invalid expression";
  const label =
    typeof row.subject === "string"
      ? row.subject.slice(0, 160)
      : "Invalid subject";
  const display = (endpoint: unknown) => {
    const e = parseTemporalEndpoint(endpoint);
    if (!e || e.unit === "unknown") return "unknown";
    const qualifier = e.qualifier === "whole" ? "" : e.qualifier + " ";
    const unit =
      e.unit === "century" ? " century" : e.unit === "decade" ? "s" : "";
    return `${qualifier}${e.value}${unit} ${e.era}`;
  };
  return `${label} (${display(row.start)} to ${display(row.end)})`;
}

/** Read older plain-mode replies. Accept one clearly separated expression,
 * never choose from a list of candidate dates or arbitrary prose. */
function parseLegacyTemporalRange(
  range: string,
): TemporalExpression | undefined {
  const direct = parseTemporalExpression(range);
  if (direct) return direct;
  const text = range.trim();
  const delimited = /^([^,():]+)[,:]\s*(.+)$|^([^()]+)\s+\(([^()]+)\)$/u.exec(
    text,
  );
  const prefix = /^(\d{3,4}\s*[–—-]\s*\d{3,4})\s+(\p{L}.*)$/u.exec(text);
  const suffix = /^(\p{L}.*?)\s+(\d{3,4}\s*[–—-]\s*\d{3,4})$/u.exec(text);
  const labeled = delimited ?? prefix ?? suffix;
  if (!labeled) return;
  const left = (labeled[1] ?? labeled[3])!.trim();
  const right = (labeled[2] ?? labeled[4])!.trim();
  for (const [label, dates] of [
    [left, right],
    [right, left],
  ] as const) {
    if (
      /[\p{L}]/u.test(label) &&
      !/\d|\b(?:centur\w*|Jahrhundert\w*|BCE|CE|excluding|except|not|no|before|after|until|since)\b/iu.test(
        label,
      )
    ) {
      const parsed = parseTemporalExpression(dates);
      if (parsed) return parsed;
    }
  }
}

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
  if (row.version !== undefined)
    return row.version === 2 ? parseVersionedTemporalClaim(row) : undefined;
  const literal =
    typeof row.range === "string"
      ? parseLegacyTemporalRange(row.range)
      : undefined;
  if (
    row.calendar === undefined ||
    row.calendar === null ||
    emptyCentury(row.calendar)
  )
    return literal;
  const structured = structuredCentury(row.calendar);
  if (!structured || !literal) return structured;
  if (literal.centuries)
    return JSON.stringify(literal.centuries) ===
      JSON.stringify(structured.centuries) &&
      literal.centuryEra === structured.centuryEra
      ? structured
      : undefined;
  if (!literal.start || !literal.end) return;
  if (
    temporalOrdinal(literal.start) >= temporalOrdinal(structured.start!) &&
    temporalOrdinal(literal.end) <= temporalOrdinal(structured.end!)
  )
    return literal;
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
