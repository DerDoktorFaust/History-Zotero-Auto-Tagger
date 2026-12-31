import { record } from "../llm/client.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import type {
  Assessment,
  DimensionAssessment,
  MissingConcept,
} from "../vocabulary/classification.ts";
import type { Passage } from "./evidence.ts";
import {
  citations,
  validateDecisions,
  subjectRangeSchema,
} from "./responses.ts";

const text = { type: "string" };
const rationaleText = { type: "string", minLength: 1, maxLength: 80 };
const array = (items: unknown) => ({ type: "array", items });
const object = (properties: Record<string, unknown>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const choice = (values: readonly string[]) =>
  values.length ? { type: "string", enum: values } : text;
const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value
        .filter((v): v is string => typeof v === "string")
        .map((v) => v.trim().slice(0, 200))
        .filter(Boolean)
    : [];
const bounded = (value: unknown) =>
  typeof value === "string" ? value.trim().slice(0, 500) : "";

export function dimensionSchema(
  ids: readonly string[],
  refs: readonly string[],
  facets: readonly string[],
  byFacet?: ReadonlyMap<string, readonly string[]>,
  _legacyYears?: readonly string[],
  includeTemporal = true,
) {
  return object({
    dimensions: object(
      Object.fromEntries(
        facets.map((id) => [
          id,
          object({
            status: choice(["classified", "not_applicable", "unresolved"]),
            selections: array(
              object({
                id: choice(byFacet?.get(id) ?? ids),
                status: choice(["supported", "uncertain", "rejected"]),
                role: choice([
                  "central",
                  "secondary",
                  "framework",
                  "incidental",
                  "background",
                  "citation",
                ]),
                rationale: rationaleText,
                evidence: array(choice(refs)),
              }),
            ),
            rationale: rationaleText,
            evidence: array(choice(refs)),
            queries: array(text),
          }),
        ]),
      ),
    ),
    subjectRanges: {
      ...array(subjectRangeSchema(refs)),
      ...(includeTemporal ? { maxItems: 4 } : { maxItems: 0 }),
    },
    missing: array(
      object({
        label: text,
        definition: text,
        reason: text,
        facet: choice(facets),
        evidence: array(choice(refs)),
      }),
    ),
  });
}

export function absentDimension(id: string): DimensionAssessment {
  return {
    id,
    status: "unresolved",
    evaluated: false,
    valid: false,
    selectedTermIds: [],
    rationale: "Dimension was not evaluated in a valid response.",
    evidence: [],
    issues: ["Missing dimension."],
    queries: [],
  };
}
export function proposalDimensions(
  engine: VocabularyEngine,
  rows?: readonly DimensionAssessment[],
) {
  return engine.vocabulary.facets.map(
    (f) => rows?.find((r) => r.id === f.id) ?? absentDimension(f.id),
  );
}
export function dimensionCoverage(rows: readonly DimensionAssessment[]) {
  const responseComplete = rows.every((r) => r.evaluated);
  return {
    required: rows.length,
    evaluated: rows.filter((r) => r.evaluated).length,
    validated: rows.filter((r) => r.evaluated && r.valid).length,
    unresolved: rows.filter((r) => r.status === "unresolved").length,
    responseComplete,
    resolved: rows.filter(
      (r) => r.evaluated && r.valid && r.status !== "unresolved",
    ).length,
    complete:
      responseComplete &&
      rows.every((r) => r.valid && r.status !== "unresolved"),
  };
}
export const dimensionStatus = (row: DimensionAssessment) =>
  row.evaluationState === "no_applicable_terms"
    ? "Evaluated; no applicable terms"
    : row.evaluationState === "not_fully_evaluated"
      ? "Not fully evaluated"
      : row.status === "not_applicable"
        ? "Not applicable"
        : row.status === "classified"
          ? "Classified"
          : "Unresolved";

export interface DimensionValidation {
  dimensions: DimensionAssessment[];
  decisions: Assessment[];
  missing: MissingConcept[];
  invalidIds: string[];
  warnings: string[];
}

/** Fixed dimension keys prevent omission/duplication in schema-capable servers.
 * Legacy array responses remain validated for existing proposals/JSON servers. */
export function dimensionRows(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value))
    return value.map(record).filter((r): r is Record<string, unknown> => !!r);
  const keyed = record(value);
  return keyed
    ? Object.entries(keyed).flatMap(([id, value]) => {
        const row = record(value);
        return row
          ? [
              {
                ...row,
                id,
                ...(row.id !== undefined && row.id !== id
                  ? { status: "invalid-key-id" }
                  : {}),
              },
            ]
          : [];
      })
    : [];
}

export function validateDimensions(
  raw: Record<string, unknown>,
  engine: VocabularyEngine,
  allowed: ReadonlySet<string>,
  passages: readonly Passage[],
  required = engine.vocabulary.facets.map((f) => f.id),
): DimensionValidation {
  const rows = dimensionRows(raw.dimensions);
  const warnings: string[] = [];
  const invalidIds: string[] = [];
  const decisions: Assessment[] = [];
  const dimensions: DimensionAssessment[] = [];
  for (const row of rows)
    if (!required.includes(String(row.id)))
      warnings.push(`Unexpected dimension: ${String(row.id)}.`);
  for (const id of required) {
    const matches = rows.filter((r) => r.id === id);
    if (!matches.length) {
      dimensions.push(absentDimension(id));
      continue;
    }
    const row = matches[0]!;
    const issues: string[] = [];
    if (!Array.isArray(raw.subjectRanges) || !Array.isArray(raw.missing))
      issues.push("Incomplete response envelope.");
    if (matches.length !== 1) issues.push("Duplicate dimension.");
    const status = row.status;
    if (
      !["classified", "not_applicable", "unresolved"].includes(String(status))
    )
      issues.push("Invalid dimension status.");
    if (
      !Array.isArray(row.selections) ||
      !Array.isArray(row.evidence) ||
      !Array.isArray(row.queries)
    )
      issues.push("Invalid dimension structure.");
    const rationale = bounded(row.rationale);
    if (!rationale) issues.push("Missing dimension explanation.");
    const unevaluated =
      /\b(?:not (?:been )?evaluated|not considered|missing prior evaluation|no evaluation (?:was )?(?:provided|performed))\b/iu.test(
        rationale,
      );
    if (unevaluated) issues.push("Explanation reports no actual evaluation.");
    const selections: unknown[] = [];
    const seen = new Set<string>();
    for (const value of Array.isArray(row.selections) ? row.selections : []) {
      const selection = record(value);
      const termId = bounded(selection?.id);
      if (seen.has(termId)) {
        issues.push(`Duplicate tag: ${termId}.`);
        continue;
      }
      seen.add(termId);
      const term = engine.get(termId);
      if (!term || !allowed.has(termId)) {
        invalidIds.push(termId || "(missing ID)");
        issues.push(`Unknown or unoffered tag: ${termId}.`);
        continue;
      }
      if (term.facet !== id) {
        issues.push(`Wrong dimension for ${termId}.`);
        continue;
      }
      const role = String(selection?.role);
      if (
        ![
          "central",
          "secondary",
          "framework",
          "incidental",
          "background",
          "citation",
        ].includes(role)
      ) {
        issues.push(`Missing or invalid substantive role for ${termId}.`);
        continue;
      }
      if (
        !["supported", "uncertain", "rejected"].includes(
          String(selection?.status),
        )
      ) {
        issues.push(`Invalid decision for ${termId}.`);
        continue;
      }
      if (
        selection?.status === "supported" &&
        ["incidental", "background", "citation"].includes(role)
      ) {
        issues.push(`Insufficient substantive role for ${termId}.`);
        selections.push({ ...selection, status: "uncertain" });
      } else selections.push(selection);
    }
    const checked = validateDecisions(
      { decisions: selections, missing: [], queries: [] },
      engine,
      allowed,
      passages,
    );
    warnings.push(...checked.warnings);
    decisions.push(...checked.decisions);
    const selectedTermIds = checked.decisions
      .filter((d) => d.status === "direct")
      .map((d) => d.termId);
    if (checked.decisions.some((d) => d.status === "uncertain"))
      issues.push("Selected claims need additional evidence or review.");
    if (status === "classified" && !selectedTermIds.length)
      issues.push("Classified dimension has no validated selected tags.");
    if (status !== "classified" && selectedTermIds.length)
      issues.push("Dimension status contradicts selected tags.");
    if (
      status === "not_applicable" &&
      selections.some((s) => record(s)?.status !== "rejected")
    )
      issues.push("Inapplicable dimension has unresolved selections.");
    const evidence = citations(row.evidence, passages, id);
    if (Array.isArray(row.evidence) && row.evidence.length && !evidence.valid)
      issues.push("Invalid dimension evidence.");
    const valid = issues.length === 0;
    dimensions.push({
      id,
      status: valid ? (status as DimensionAssessment["status"]) : "unresolved",
      evaluated:
        !unevaluated &&
        matches.length === 1 &&
        ["classified", "not_applicable", "unresolved"].includes(
          String(status),
        ) &&
        !!rationale &&
        Array.isArray(row.selections) &&
        Array.isArray(row.evidence) &&
        Array.isArray(row.queries),
      valid,
      selectedTermIds,
      rationale: rationale || "No explanation returned.",
      evidence: evidence.evidence,
      issues,
      queries: strings(row.queries),
      ...(typeof row.confidence === "number" &&
      row.confidence >= 0 &&
      row.confidence <= 1
        ? { confidence: row.confidence }
        : {}),
    });
  }
  const concepts = validateDecisions(
    {
      decisions: [],
      missing: Array.isArray(raw.missing) ? raw.missing : [],
      queries: [],
    },
    engine,
    allowed,
    passages,
  );
  for (const dim of dimensions)
    for (const issue of dim.issues) warnings.push(`${dim.id}: ${issue}`);
  if (!Array.isArray(raw.subjectRanges) || !Array.isArray(raw.missing))
    warnings.push(
      "Incomplete response envelope (subjectRanges or missing absent).",
    );
  return {
    dimensions,
    decisions,
    missing: concepts.missing,
    invalidIds,
    warnings,
  };
}

/** Remove redundant explicit ancestors; the unchanged implication engine supplies them. */
export function reduceRedundant(
  engine: VocabularyEngine,
  decisions: readonly Assessment[],
): Assessment[] {
  const direct = new Set(
    decisions.filter((d) => d.status === "direct").map((d) => d.termId),
  );
  const blocked = new Set(
    decisions
      .filter((d) => d.status !== "direct" && !d.rejectionScope)
      .map((d) => d.termId),
  );
  const inherited = new Set<string>();
  function visit(id: string, seen = new Set<string>()) {
    if (seen.has(id)) return;
    seen.add(id);
    for (const parent of engine.get(id)?.implies ?? []) {
      if (blocked.has(parent)) continue;
      inherited.add(parent);
      visit(parent, seen);
    }
  }
  for (const id of direct) if (!blocked.has(id)) visit(id);
  // Keep independent scope evidence and explicit review conflicts.
  return decisions.filter(
    (d) =>
      d.status !== "direct" ||
      ["geography", "period", "subject"].includes(
        engine.get(d.termId)?.facet ?? "",
      ) ||
      !inherited.has(d.termId) ||
      decisions.some(
        (other) => other.termId === d.termId && other.status !== "direct",
      ),
  );
}
