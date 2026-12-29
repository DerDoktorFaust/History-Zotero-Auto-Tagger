import { readFileSync } from "node:fs";
import { VocabularyEngine } from "../../src/vocabulary/engine.ts";
import { RequestBudget } from "../../src/llm/client.ts";
import type { Proposal } from "../../src/classification/pipeline.ts";
import type { PublicationMetadata } from "../../src/classification/evidence.ts";
export const engine = new VocabularyEngine(
  readFileSync(
    new URL("../../vocabulary/scholarly-vocabulary.json", import.meta.url),
    "utf8",
  ),
);
export const publication = {
  id: 1,
  libraryID: 1,
  key: "SYNTH001",
  title: "<script>History of Bavaria</script>",
};
export const metadata: PublicationMetadata = {
  publication,
  title: publication.title,
  abstract: "",
  creators: ["author: Synthetic Author"],
  publicationDate: "2026",
  itemType: "book",
  publicationPlace: "",
  publisher: "",
  container: "",
  language: "",
};
export function proposal(): Proposal {
  const settings = {
    apiBaseURL: "http://127.0.0.1:1234/v1",
    modelIdentifier: "synthetic-model",
    connectionName: "Synthetic provider",
    contextTokens: 8192,
    generationTokens: 1200,
    timeoutSeconds: 30,
    maxRequests: 5,
    maxSeconds: 120,
    thorough: false,
  };
  return {
    result: engine.evaluate({
      publication,
      decisions: [
        {
          termId: "geo.bavaria",
          status: "direct",
          rationale: "Historical focus",
          evidence: ["P1-1 — PDF page 1, excerpt 1: “Historical Bavaria”"],
        },
      ],
      proposedMissingConcepts: [
        {
          label: "Synthetic missing concept",
          rationale: "Separate future review",
          evidence: [],
        },
      ],
    }),
    settings,
    source: "pdf",
    fullExtraction: true,
    coverage: {
      usedPassages: 1,
      availablePassages: 1,
      usedCharacters: 10,
      availableCharacters: 10,
      usedSections: 1,
      availableSections: 1,
      candidateIds: 1,
      offeredIds: 1,
    },
    warnings: [],
    invalidIds: [],
    model: "synthetic-model",
    timing: { extractionMs: 10, evidenceMs: 2, retrievalMs: 3, totalMs: 40 },
    inference: new RequestBudget(settings).metrics,
    analysis: { concepts: [], queries: [] },
    priorAssessments: [],
    audit: [],
    followUpRequests: 0,
  };
}
