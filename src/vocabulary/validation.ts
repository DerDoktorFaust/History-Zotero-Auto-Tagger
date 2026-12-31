import { normalize } from "./normalization.ts";
import type { HistoricalYear, Vocabulary } from "./types.ts";

export const SCHEMA_VERSION = "1.1.0";

function requireValid(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error("Invalid vocabulary: " + message);
}

function object(value: unknown, path: string): Record<string, unknown> {
  requireValid(
    value && typeof value === "object" && !Array.isArray(value),
    path,
  );
  return value as Record<string, unknown>;
}

function string(value: unknown, path: string): asserts value is string {
  requireValid(typeof value === "string" && !!normalize(value), path);
}

function array(value: unknown, path: string): unknown[] {
  requireValid(Array.isArray(value), path);
  return value;
}

function strings(value: unknown, path: string): asserts value is string[] {
  const entries = array(value, path);
  for (const entry of entries) string(entry, path);
  requireValid(
    new Set(entries).size === entries.length,
    path + " contains duplicates",
  );
}

export function signedYear(value: HistoricalYear): number {
  const year = object(value, "historical year");
  requireValid(
    Number.isSafeInteger(year.year) &&
      Number(year.year) > 0 &&
      (year.era === "BCE" || year.era === "CE"),
    "invalid historical year",
  );
  return Number(year.year) * (year.era === "BCE" ? -1 : 1);
}

function checkFields(
  row: Record<string, unknown>,
  fields: string[],
  path: string,
): void {
  for (const field of fields) string(row[field], path + "." + field);
}

// Parse first, then inspect object keys because JSON.parse otherwise silently
// overwrites earlier occurrences of a key. Strings are consumed as whole tokens.
export function parseVocabulary(json: string, custom = false): Vocabulary {
  const value: unknown = JSON.parse(json);
  const objects: Set<string>[] = [];
  for (const token of json.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}]/g)) {
    if (token[0] === "{") objects.push(new Set());
    else if (token[0] === "}") objects.pop();
    else if (token[2]) {
      const key: string = JSON.parse(token[1]!);
      const keys = objects[objects.length - 1]!;
      requireValid(!keys.has(key), "duplicate JSON object key " + key);
      keys.add(key);
    }
  }
  return validateVocabulary(value, custom);
}

export function validateVocabulary(data: unknown, custom = false): Vocabulary {
  const root = object(data, "root");
  const knownFields = (
    row: Record<string, unknown>,
    allowed: string[],
    path: string,
  ) => {
    if (custom)
      for (const key of Object.keys(row))
        requireValid(
          allowed.includes(key),
          "unsupported " + path + " field " + key,
        );
  };
  knownFields(
    root,
    [
      "schema_version",
      "vocabulary_version",
      "created",
      "name",
      "description",
      "status",
      "classification_rules",
      "facets",
      "term_count",
      "terms",
      "contextual_search_expressions",
    ],
    "root",
  );
  if (custom && root.vocabulary_version === undefined)
    root.vocabulary_version = "unversioned";
  requireValid(
    root.schema_version === SCHEMA_VERSION,
    "unsupported schema version",
  );
  checkFields(
    root,
    ["vocabulary_version", "created", "name", "description", "status"],
    "root",
  );
  strings(root.classification_rules, "classification rules");
  requireValid(
    root.classification_rules.length > 0,
    "empty classification rules",
  );
  const facets = new Set<string>();
  for (const value of array(root.facets, "facets")) {
    const row = object(value, "facet");
    knownFields(
      row,
      ["id", "name", "definition", "assignment_rule"],
      "dimension",
    );
    checkFields(row, ["id", "name", "definition", "assignment_rule"], "facet");
    const id = row.id as string;
    requireValid(
      /^[a-z][a-z-]*$/.test(id) && !facets.has(id),
      "duplicate or invalid facet " + id,
    );
    if (custom)
      requireValid(
        [
          "geography",
          "chronology",
          "period",
          "subject",
          "concept",
          "event",
          "institution",
          "person",
          "method",
          "genre",
          "discipline",
        ].includes(id),
        "unsupported classification dimension " + id,
      );
    facets.add(id);
  }
  const names = new Map<string, string>();
  const aliases = new Set<string>();
  const ids = new Set<string>();
  const usedFacets = new Set<string>();
  const terms = array(root.terms, "terms");
  requireValid(
    terms.length > 0 && root.term_count === terms.length,
    "declared term count",
  );
  for (const value of terms) {
    const row = object(value, "term");
    knownFields(
      row,
      [
        "id",
        "label",
        "facet",
        "definition",
        "scope_note",
        "aliases",
        "broader",
        "implies",
        "related",
        "authority_refs",
        "geographical_scope",
        "period_candidate_years",
        "historical_dates",
      ],
      "term",
    );
    checkFields(
      row,
      ["id", "label", "facet", "definition", "scope_note"],
      "term",
    );
    const id = row.id as string;
    requireValid(
      /^[a-z]+\.[a-z0-9-]+$/.test(id) && !ids.has(id),
      "duplicate or invalid ID " + id,
    );
    ids.add(id);
    requireValid(facets.has(row.facet as string), "unknown facet for " + id);
    usedFacets.add(row.facet as string);
    for (const field of ["aliases", "broader", "implies", "related"])
      strings(row[field], id + "." + field);
    if ("geographical_scope" in row)
      strings(row.geographical_scope, id + ".geographical_scope");
    if ("period_candidate_years" in row) {
      const years = array(
        row.period_candidate_years,
        id + ".period_candidate_years",
      );
      requireValid(
        row.facet === "period" &&
          years.length === 2 &&
          years.every(
            (year) =>
              typeof year === "number" &&
              Number.isInteger(year) &&
              year >= 1 &&
              year <= 2099,
          ) &&
          Number(years[0]) <= Number(years[1]),
        "invalid period candidate years " + id,
      );
    }
    for (const name of [row.label as string, ...(row.aliases as string[])]) {
      const key = normalize(name);
      requireValid(
        !names.has(key),
        "ambiguous normalized label or alias " + name,
      );
      names.set(key, id);
    }
    for (const alias of row.aliases as string[]) aliases.add(normalize(alias));
    for (const authority of array(row.authority_refs, id + ".authority_refs")) {
      const ref = object(authority, id + ".authority_refs");
      knownFields(
        ref,
        [
          "scheme",
          "identifier",
          "uri",
          "verification_source",
          "relationship",
          "verified_on",
        ],
        "authority reference",
      );
      checkFields(
        ref,
        [
          "scheme",
          "identifier",
          "uri",
          "verification_source",
          "relationship",
          "verified_on",
        ],
        id + ".authority_refs",
      );
      requireValid(
        ref.scheme === "GND" &&
          (ref.verification_source as string).includes(
            ref.identifier as string,
          ),
        "invalid authority reference " + id,
      );
    }
    if ("historical_dates" in row) {
      const dates = object(row.historical_dates, id + ".historical_dates");
      knownFields(
        dates,
        ["kind", "start", "end", "display", "inherit_calendar"],
        "historical dates",
      );
      if (custom)
        for (const key of ["start", "end"])
          if (dates[key] !== undefined)
            knownFields(
              object(dates[key], "historical year"),
              ["year", "era"],
              "historical year",
            );
      string(dates.display, id + ".date display");
      if (dates.kind === "conventional_or_event_extent") {
        requireValid(
          dates.inherit_calendar === false &&
            !("start" in dates) &&
            !("end" in dates),
          "invalid conventional dates " + id,
        );
      } else {
        requireValid(
          row.facet === "chronology",
          "calendar outside chronology " + id,
        );
        const end = signedYear(dates.end as HistoricalYear);
        if (dates.kind === "inclusive_calendar_bin") {
          const start = signedYear(dates.start as HistoricalYear);
          requireValid(
            start <= end && Math.sign(start) === Math.sign(end),
            "invalid calendar interval " + id,
          );
        } else
          requireValid(
            dates.kind === "open_calendar_bin" &&
              (custom
                ? (dates.end as HistoricalYear).era === "BCE"
                : end === -5001) &&
              !("start" in dates),
            "invalid open calendar bin " + id,
          );
      }
    }
  }
  requireValid(usedFacets.size === facets.size, "unused facets");
  const vocabulary = root as unknown as Vocabulary;
  const byId = new Map(vocabulary.terms.map((term) => [term.id, term]));
  for (const term of vocabulary.terms) {
    if (term.facet === "chronology")
      requireValid(
        term.historical_dates &&
          term.historical_dates.kind !== "conventional_or_event_extent",
        "missing calendar dates " + term.id,
      );
    for (const field of [
      "broader",
      "implies",
      "related",
      "geographical_scope",
    ] as const) {
      for (const target of term[field] ?? []) {
        const parent = byId.get(target);
        requireValid(
          parent && target !== term.id,
          "invalid " + field + " target for " + term.id,
        );
        if (field === "related")
          requireValid(
            parent.related.includes(term.id),
            "asymmetric related link " + term.id,
          );
        if (field === "geographical_scope")
          requireValid(
            parent.facet === "geography",
            "non-geographical scope " + term.id,
          );
        if (field === "implies") {
          requireValid(
            term.broader.includes(target),
            "implies outside broader " + term.id,
          );
          requireValid(
            term.facet !== "geography" || parent.facet === "geography",
            "geographical implication " + term.id,
          );
          requireValid(
            parent.facet !== "chronology" ||
              (term.facet === "chronology" &&
                term.historical_dates?.kind === "inclusive_calendar_bin"),
            "invalid chronological implication " + term.id,
          );
        }
      }
    }
  }

  for (const edge of ["broader", "implies"] as const) {
    const visited = new Set<string>();
    const visiting = new Set<string>();
    function visit(id: string): void {
      requireValid(!visiting.has(id), edge + " cycle at " + id);
      if (visited.has(id)) return;
      visiting.add(id);
      for (const target of byId.get(id)![edge]) visit(target);
      visiting.delete(id);
      visited.add(id);
    }
    for (const id of ids) visit(id);
  }

  const contextual = new Set<string>();
  for (const value of array(
    root.contextual_search_expressions,
    "contextual search expressions",
  )) {
    const row = object(value, "contextual expression");
    knownFields(
      row,
      ["expression", "scope_note", "candidate_term_ids", "title_geography"],
      "contextual expression",
    );
    string(row.expression, "expression");
    string(row.scope_note, "contextual scope");
    strings(row.candidate_term_ids, "contextual candidates");
    const key = normalize(row.expression);
    requireValid(
      (!aliases.has(key) ||
        (row.title_geography &&
          row.candidate_term_ids.includes(names.get(key) ?? ""))) &&
        !contextual.has(key),
      "ambiguous contextual expression " + row.expression,
    );
    requireValid(
      row.candidate_term_ids.length &&
        row.candidate_term_ids.every((id) => ids.has(id)),
      "invalid contextual candidates " + row.expression,
    );
    const canonical = names.get(key);
    requireValid(
      !canonical || row.candidate_term_ids.includes(canonical),
      "context omits canonical label " + row.expression,
    );
    if (row.title_geography !== undefined) {
      const rule = object(row.title_geography, "title geography");
      knownFields(rule, ["term_id", "years", "context"], "title geography");
      string(rule.term_id, "title geography term");
      requireValid(
        row.candidate_term_ids.includes(rule.term_id) &&
          byId.get(rule.term_id)?.facet === "geography",
        "invalid title geography term " + rule.term_id,
      );
      if (rule.years !== undefined) {
        const years = array(rule.years, "title geography years");
        requireValid(
          years.length === 2 &&
            years.every(
              (year) =>
                typeof year === "number" &&
                Number.isInteger(year) &&
                year >= 1 &&
                year <= 2099,
            ) &&
            Number(years[0]) <= Number(years[1]),
          "invalid title geography years " + row.expression,
        );
      }
      if (rule.context !== undefined) {
        strings(rule.context, "title geography context");
        requireValid(
          !!rule.years && rule.context.length > 0,
          "invalid title geography context " + row.expression,
        );
      }
    }
    contextual.add(key);
  }

  if (custom) {
    // Partial calendars are supported only with the existing operational century
    // and ten-year decade shapes. Arbitrary interval ontologies are out of scope.
    const seen = new Set<string>();
    for (const term of vocabulary.terms.filter(
      (t) => t.facet === "chronology",
    )) {
      const d = term.historical_dates!;
      if (d.kind === "conventional_or_event_extent")
        throw new Error("Calendar dates required for " + term.id);
      const key =
        d.kind === "inclusive_calendar_bin"
          ? signedYear(d.start) + ":" + signedYear(d.end)
          : "open:" + signedYear(d.end);
      requireValid(!seen.has(key), "duplicate calendar interval " + term.id);
      seen.add(key);
      if (d.kind === "inclusive_calendar_bin") {
        const width = Math.abs(signedYear(d.end) - signedYear(d.start)) + 1;
        const century =
          width === 100 &&
          (d.start.era === "BCE"
            ? d.start.year % 100 === 0
            : d.start.year % 100 === 0);
        const firstCE =
          d.start.era === "CE" && d.start.year === 1 && d.end.year === 99;
        const decade =
          d.start.era === "CE" && width === 10 && d.start.year % 10 === 0;
        requireValid(
          century || firstCE || decade,
          "unsupported calendar-bin shape " + term.id,
        );
      }
      for (const parentId of term.implies) {
        const parent = byId.get(parentId)?.historical_dates;
        requireValid(
          d.kind === "inclusive_calendar_bin" &&
            parent?.kind === "inclusive_calendar_bin" &&
            signedYear(d.start) >= signedYear(parent.start) &&
            signedYear(d.end) <= signedYear(parent.end),
          "calendar implication is not containment " + term.id,
        );
      }
    }
    return vocabulary;
  }

  // Validate the released calendar scheme, including the intentionally short first CE century.
  const bins = vocabulary.terms.filter(
    (t) => t.historical_dates?.kind === "inclusive_calendar_bin",
  );
  const intervals = new Map(
    bins.map((t) => {
      const dates = t.historical_dates as Extract<
        NonNullable<typeof t.historical_dates>,
        { kind: "inclusive_calendar_bin" }
      >;
      return [
        signedYear(dates.start) + ":" + signedYear(dates.end),
        t,
      ] as const;
    }),
  );
  requireValid(
    bins.length === 94 && intervals.size === bins.length,
    "calendar bin count or duplicate intervals",
  );
  for (let start = -5000; start < 2100; start += 100) {
    const first = start === 0 ? 1 : start;
    const end = start + 99;
    const century = intervals.get(first + ":" + end);
    requireValid(
      century && !century.implies.length,
      "invalid century at " + first,
    );
  }
  for (let start = 1800; start < 2030; start += 10) {
    const decade = intervals.get(start + ":" + (start + 9));
    const centuryStart = Math.floor(start / 100) * 100;
    const century = intervals.get(centuryStart + ":" + (centuryStart + 99));
    requireValid(
      decade &&
        century &&
        decade.implies.length === 1 &&
        decade.implies[0] === century.id &&
        century.implies.length === 0,
      "invalid decade inheritance " + start,
    );
  }
  requireValid(
    vocabulary.terms.filter(
      (t) =>
        t.historical_dates?.kind === "open_calendar_bin" && !t.implies.length,
    ).length === 1,
    "open calendar bin count",
  );
  return vocabulary;
}
