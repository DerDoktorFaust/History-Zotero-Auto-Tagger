import { record } from "../llm/client.ts";

export const scholarlyRelationships = [
  "employed",
  "theoretical_engagement",
  "substantive_evaluation",
  "evaluated",
  "disciplinary_orientation",
  "substantive_discussion",
  "discussed",
  "incidental_discussion",
  "source_material_only",
  "mention",
  "uncertain",
  "not_applicable",
] as const;
const method = [
  "employed",
  "theoretical_engagement",
  "substantive_evaluation",
  "evaluated",
  "substantive_discussion",
];
const discipline = [
  "disciplinary_orientation",
  "theoretical_engagement",
  "substantive_evaluation",
  "evaluated",
];
export function positiveRelationships(facet: string): readonly string[] {
  return facet === "method"
    ? method
    : facet === "discipline"
      ? discipline
      : ["not_applicable"];
}
export function scholarlyRule(facet: string) {
  if (!["method", "discipline"].includes(facet))
    return { allowedPositiveRelationships: ["not_applicable"] };
  const meanings: Record<string, string> = {
    employed: "Actually used as the author's scholarly research method",
    disciplinary_orientation:
      "Substantive scholarly orientation of this publication",
    theoretical_engagement:
      "Substantive engagement with scholarly theory/framework",
    substantive_evaluation:
      "Systematic assessment of the approach/field, not source provenance",
    evaluated: "Substantive methodological evaluation",
    substantive_discussion: "Substantive scholarly treatment of a method",
  };
  return {
    allowedPositiveRelationships: positiveRelationships(facet),
    instruction:
      facet === "discipline"
        ? "Establish the work's scholarly orientation, substantive theoretical engagement, or substantive methodological evaluation of this field. employed describes a method and is incompatible here; mere use of products or source materials does not establish a discipline."
        : facet === "method"
          ? "Establish actual employment, theoretical engagement, substantive evaluation or substantive scholarly discussion of this approach in this work. Incidental discussion, historical actors' practices and source provenance are insufficient."
          : "Use not_applicable with an empty explanation for this facet.",
    relationshipMeanings: Object.fromEntries(
      positiveRelationships(facet).map((r) => [r, meanings[r]]),
    ),
  };
}
export function parseScholarly(
  value: unknown,
): { relationship: string; explanation: string } | undefined {
  const r = record(value);
  return r &&
    typeof r.relationship === "string" &&
    typeof r.explanation === "string"
    ? {
        relationship: r.relationship.trim().slice(0, 100),
        explanation: r.explanation.trim().slice(0, 500),
      }
    : undefined;
}
export function scholarlySupport(facet: string, value: unknown) {
  if (!["method", "discipline"].includes(facet))
    return { valid: true, repairable: false, issues: [] as string[] };
  const r = parseScholarly(value),
    issues: string[] = [];
  const compatible =
    !!r && positiveRelationships(facet).includes(r.relationship);
  if (!compatible)
    issues.push(
      `Incompatible scholarly relationship for ${facet}: ${r?.relationship || "missing"}. Positive relationships: ${positiveRelationships(facet).join(", ")}.`,
    );
  if (!r || r.explanation.length < 15)
    issues.push(
      "A substantive scholarly relationship explanation is required.",
    );
  const noun =
    "(?:(?:physical|literary|historical|primary|printed|archival|visual|oral|material|written|published)\\s+)*(?:sources?|materials?|leaflets?|journals?|documents?|texts?|objects?|records?|images?|interviews?)";
  const sourceOnly =
    !!r &&
    (new RegExp(
      `^(?:(?:the author|this study|the chapter|it|we)\\s+)?(?:uses?|analy[sz]es?|examines?|studies|draws? on)\\s+${noun}(?:\\s*(?:,|and|or)\\s*${noun})*(?: as (?:sources|evidence))?[.!]?$`,
      "iu",
    ).test(r.explanation) ||
      /\b(?:only|solely|merely|just)\b[^.!?]*(?:sources?|materials?|leaflets?|journals?|documents?)\b/iu.test(
        r.explanation,
      ));
  if (sourceOnly)
    issues.push(
      "Source materials or products alone do not establish scholarly practice/orientation.",
    );
  return {
    valid: !issues.length,
    repairable:
      !compatible &&
      !sourceOnly &&
      ![
        "source_material_only",
        "mention",
        "incidental_discussion",
        "uncertain",
      ].includes(r?.relationship ?? ""),
    issues,
  };
}
