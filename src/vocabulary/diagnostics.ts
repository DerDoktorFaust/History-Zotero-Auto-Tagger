import type { VocabularyState } from "./engine.ts";

export function vocabularyDiagnostic(
  state: VocabularyState,
  input: string,
): string {
  if (state.status === "invalid")
    return "Vocabulary validation failed. Engine unavailable.\n" + state.reason;
  const engine = state.engine;
  const v = engine.vocabulary;
  const status = `Vocabulary ${v.vocabulary_version} · schema ${v.schema_version}\n${v.term_count.toLocaleString("en-US")} canonical terms · ${v.facets.length} facets\nValidation passed.`;
  const query = input.trim();
  if (!query) return status;
  if (query.toLowerCase().startsWith("inherit:")) {
    const name = query.slice(8).trim();
    const term = engine.lookup(name);
    if (!term)
      return (
        status +
        "\nNo exact controlled term found. Use a canonical ID, label or exact alias."
      );
    const result = engine.evaluate({
      publication: {
        id: 0,
        libraryID: 0,
        key: "DIAGNOSTIC",
        title: "Diagnostic",
      },
      decisions: [
        {
          termId: term.id,
          status: "direct",
          evidence: [],
          rationale: "Diagnostic only",
        },
      ],
    });
    const paths = result.terms
      .flatMap((row) => row.inferencePaths)
      .map((path) => path.map((id) => engine.get(id)!.label).join(" → "));
    return (
      status +
      "\n\nDirect (hypothetical): " +
      term.label +
      " [" +
      term.id +
      "]\n" +
      (paths.length ? paths.join("\n") : "No automatic implications.") +
      "\n\nDiagnostic only. No tags changed."
    );
  }
  const result = engine.retrieval.search(query, { limit: 10, expand: true });
  const ambiguity = result.signals
    .filter((signal) => signal.kind === "contextual")
    .map(
      (signal) =>
        signal.expression +
        ": " +
        signal.candidateTermIds.map((id) => engine.get(id)!.label).join(" / ") +
        "\n" +
        signal.scopeNote,
    );
  return (
    status +
    "\n\nCandidate search — " +
    result.total +
    " matches (showing up to 10)\n" +
    result.candidates
      .map((candidate) => candidate.label + " [" + candidate.id + "]")
      .join("\n") +
    (ambiguity.length
      ? "\n\nContextual guidance:\n" + ambiguity.join("\n")
      : "") +
    "\n\nCandidate signals require scholarly evidence."
  );
}
