import {
  canInspectComparison,
  comparison,
  consolidate,
  loadResults,
  summarize,
  type Comparison,
  type SavedComparison,
  type Strategy,
} from "./model.ts";
import type { Batch, BatchEntry, BatchStorage } from "../batch.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import type { TagManager, TagTarget } from "../application/operations.ts";
import { historyFingerprint } from "../history/records.ts";
import { publicationKey } from "../history/batch-selection.ts";
import { RequestBudget } from "../llm/client.ts";

export class ComparisonService {
  constructor(
    readonly storage: BatchStorage,
    readonly engine: () => VocabularyEngine,
  ) {}
  async load(original: string, alternative: string, scope?: string[]) {
    const jobs = await this.storage.summaries?.();
    const a = jobs?.find((j) => j.id === original),
      b = jobs?.find((j) => j.id === alternative);
    if (!a || !b || !canInspectComparison(a) || !canInspectComparison(b))
      throw new Error(
        "Choose two retained completed or inactive paused/interrupted jobs; active jobs remain untouched.",
      );
    const aa = await loadResults(this.storage, a),
      bb = a === b ? aa : await loadResults(this.storage, b);
    return comparison(
      original,
      alternative,
      aa,
      bb,
      this.engine(),
      scope ? new Set(scope) : undefined,
    );
  }
  async save(
    c: Comparison,
    scope?: string[],
    extra: Partial<Pick<SavedComparison, "strategy" | "operationID">> = {},
  ) {
    if (!this.storage.comparisons)
      throw new Error("Comparison persistence unavailable.");
    const record: SavedComparison = {
      version: 1,
      id: `comparison-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      createdAt: new Date().toISOString(),
      original: c.original,
      alternative: c.alternative,
      publications: scope,
      fingerprint: c.fingerprint,
      ...extra,
    };
    // Reused results can reference an earlier job than the chosen batch.
    record.sources = [
      ...new Set(
        c.rows.flatMap((r) =>
          [
            r.original?.identity.jobID,
            r.alternative?.identity.jobID,
            ...(r.original?.identity.consolidation?.sourceResults ?? []),
            ...(r.alternative?.identity.consolidation?.sourceResults ?? []),
          ].filter((id): id is string => !!id),
        ),
      ),
    ];
    record.statistics = [
      ...new Set(
        c.rows.map((r) => (r.original ?? r.alternative)!.publication.libraryID),
      ),
    ].map((libraryID) => ({
      libraryID,
      summary: summarize(
        c.rows.filter(
          (r) =>
            (r.original ?? r.alternative)!.publication.libraryID === libraryID,
        ),
      ),
    }));
    await this.storage.comparisons.save(record);
    return record;
  }
  async prepare(
    c: Comparison,
    strategy: Strategy,
    selected: Set<string>,
    tags: TagManager,
    validate: (entry: BatchEntry) => Promise<void>,
    pluginVersion: string,
    busy: () => boolean,
  ) {
    if (busy())
      throw new Error(
        "Wait for active classification or tag processing before preparing consolidation.",
      );
    if (
      !Object.hasOwn(
        { original: 1, alternative: 1, merge: 1, shared: 1 },
        strategy,
      )
    )
      throw new Error("Explicitly select a strategy.");
    const fresh = await this.load(
      c.original,
      c.alternative,
      c.rows.map((r) => r.key),
    );
    if (fresh.fingerprint !== c.fingerprint)
      throw new Error(
        "Source results or review decisions changed; refresh the comparison before consolidation.",
      );
    const engine = this.engine(),
      targets: TagTarget[] = [],
      exclusions: string[] = [];
    const plans = new Map<string, ReturnType<typeof consolidate>>();
    const sourceRows = new Map<string, (typeof c.rows)[number]>();
    for (const row of c.rows) {
      if (!selected.has(row.key)) continue;
      const plan = consolidate(row, strategy, engine);
      if (plan.conflicts.length) {
        exclusions.push(
          `${(row.original ?? row.alternative)!.publication.title}: ${plan.conflicts.join(" ")}`,
        );
        continue;
      }
      plans.set(row.key, plan);
      sourceRows.set(row.key, row);
    }
    if (!plans.size)
      throw new Error(
        `No eligible publications. ${exclusions.slice(0, 10).join("\n")}`,
      );
    const reference = await this.save(
      c,
      c.rows.map((r) => r.key),
      { strategy },
    );
    const derived: Batch = {
      version: 1,
      historyVersion: 1,
      id: `consolidated-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      pluginVersion,
      timestamp: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      finished: true,
      preservedSources: reference.sources,
      elapsedMs: 0,
      rejected: [],
      entries: [],
    };
    // Read each referenced source job once; diagnostic records are unreachable.
    const jobs = new Set(
      [...sourceRows.values()].map((r) => r.original!.identity.jobID),
    );
    for (const jobID of jobs) {
      const accept = async (entry: BatchEntry) => {
        const key = publicationKey(entry),
          row = sourceRows.get(key),
          plan = plans.get(key);
        if (!plan || row?.original?.identity.jobID !== jobID || !entry.proposal)
          return;
        try {
          await validate(entry);
        } catch (error) {
          exclusions.push(
            `${entry.title}: ${error instanceof Error ? error.message : "Current source unavailable"}`,
          );
          plans.delete(key);
          return;
        }
        const a = row.original,
          b = row.alternative!;
        const result = engine.evaluate({
          publication: a.publication,
          decisions: plan.ids.map((termId) => ({
            termId,
            status: "direct",
            rationale: `Accepted saved classification; comparison ${reference.id}`,
            evidence: [],
          })),
        });
        result.vocabularyIdentity = engine.identity;
        // Validation computes closure for all selected accepted IDs. Retain their
        // observed assignment origins and source paths in the consolidated result.
        result.scholarlyAssessment = {
          ...result.scholarlyAssessment,
          decisions: result.scholarlyAssessment.decisions.filter((d) =>
            plan.direct.includes(d.termId),
          ),
        };
        for (const term of result.terms)
          if (plan.inherited.includes(term.termId)) {
            term.status = "inherited";
            term.assessments = [];
            term.inferencePaths = [
              ...(a.inheritance[term.termId] ?? []),
              ...(b.inheritance[term.termId] ?? []),
            ];
          }
        const e: BatchEntry = {
          id: entry.id,
          libraryID: entry.libraryID,
          key: entry.key,
          title: entry.title,
          metadata: entry.metadata,
          status: "Completed",
          applied: 0,
          completedAt: derived.completedAt,
          history: {
            vocabulary: engine.identity,
            metadataFingerprint: entry.history?.metadataFingerprint,
            sourceSnapshot: entry.history?.sourceSnapshot,
            classificationRevision: entry.history?.classificationRevision,
            configurationFingerprint: historyFingerprint([
              strategy,
              a.identity,
              b.identity,
            ]),
            methodFingerprint: entry.history?.methodFingerprint,
            consolidation: {
              comparisonID: reference.id,
              sourceResults: [
                ...new Set([
                  a.identity.jobID,
                  b.identity.jobID,
                  ...(a.identity.consolidation?.sourceResults ?? []),
                  ...(b.identity.consolidation?.sourceResults ?? []),
                ]),
              ],
              strategy,
              terms: plan.provenance,
              direct: plan.direct,
              inherited: plan.inherited,
            },
            deterministicIds: [
              ...new Set([
                ...(a.deterministic ?? []),
                ...(b.deterministic ?? []),
              ]),
            ].filter((id) => plan.ids.includes(id)),
            tags: plan.ids.map((id) => ({
              id,
              label: engine.get(id)!.label,
              origin: plan.direct.includes(id) ? "direct" : "inherited",
            })),
          },
          proposal: {
            ...entry.proposal,
            vocabulary: entry.proposal.vocabulary,
            result,
            warnings: [
              `Consolidated accepted saved results (${strategy}); no inference performed.`,
            ],
            compactDiagnostics: undefined,
            diagnostics: undefined,
            adjudication: undefined,
            admission: undefined,
            chronology: undefined,
            attachments: undefined,
            semantic: undefined,
            audit: [],
            priorAssessments: [],
            analysis: { concepts: [], queries: [] },
            model: "Consolidated saved results",
            timing: {
              extractionMs: 0,
              evidenceMs: 0,
              retrievalMs: 0,
              totalMs: 0,
            },
            inference: new RequestBudget(entry.proposal.settings).metrics,
          },
          review: {
            schemaVersion: 1,
            classification: result,
            publication: a.publication,
            vocabularyVersion: engine.identity.version,
            existingTags: [],
            decisions: plan.ids.map((termId) => ({
              termId,
              decision: "accepted",
            })),
            acceptedTermIds: plan.ids,
            inheritedTermIds: plan.inherited,
            additions: plan.ids.map((termId) => ({
              termId,
              label: engine.get(termId)!.label,
            })),
            pendingTermIds: [],
            complete: true,
          },
        };
        derived.entries.push(e);
        targets.push({
          publication: a.publication,
          classificationID: derived.id,
          replaceClassificationIDs: [a.identity.jobID],
          expectedVocabulary: engine.identity.fingerprint,
          expectedSource: a.identity.metadata!,
          expectedSources: a.identity.source!,
          accepted: plan.ids.map((id) => ({
            tag: engine.get(id)!.label,
            type: 0,
            termID: id,
            vocabulary: engine.identity.fingerprint,
          })),
          comparison: {
            id: reference.id,
            strategy,
            sources: [a.identity.jobID, b.identity.jobID],
            terms: plan.provenance,
          },
        });
      };
      if (this.storage.statistics) {
        for await (const r of this.storage.statistics(jobID))
          if (!r.unavailable) await accept(r.entry);
      } else {
        const b = await this.storage.load?.(jobID);
        for (const e of b?.entries ?? []) await accept(e);
      }
    }
    if (!targets.length)
      throw new Error(
        `No current publications remain eligible. ${exclusions.slice(0, 10).join("\n")}`,
      );
    if (
      busy() ||
      this.engine().identity.fingerprint !== engine.identity.fingerprint
    )
      throw new Error(
        "Processing or vocabulary changed during preparation; preview again.",
      );
    await this.storage.save(derived);
    const operation = await tags.prepare("replace", targets, {}, async () => {
      if (this.engine().identity.fingerprint !== engine.identity.fingerprint)
        throw new Error("Configuration changed; preview again.");
    });
    reference.operationID = operation.id;
    await this.storage.comparisons!.save(reference);
    return {
      operation,
      reference,
      derived,
      exclusions,
      selected: selected.size,
    };
  }
}
