/** One source of truth for the unchanged lexical-only admission baseline. */
export function lexicalAllocation(
  dimension: string,
  thorough: boolean,
): number {
  return ["subject", "concept"].includes(dimension)
    ? thorough
      ? 14
      : 10
    : thorough
      ? 7
      : 5;
}
export function lexicalEligible(
  dimension: string,
  candidate: { id: string; rank: number; priority: boolean },
  thorough: boolean,
  deterministicIds: readonly string[] = [],
): boolean {
  return (
    candidate.priority ||
    candidate.rank <= lexicalAllocation(dimension, thorough) ||
    deterministicIds.includes(candidate.id)
  );
}

export interface SemanticExpansion {
  subject: number;
  concept: number;
  method: number;
  other: number;
}
export const defaultSemanticExpansion: Readonly<SemanticExpansion> =
  Object.freeze({ subject: 3, concept: 3, method: 3, other: 2 });
export function semanticAllocation(
  dimension: string,
  expansion: SemanticExpansion = defaultSemanticExpansion,
): number {
  return dimension === "chronology"
    ? 0
    : dimension === "subject" ||
        dimension === "concept" ||
        dimension === "method"
      ? expansion[dimension]
      : expansion.other;
}
