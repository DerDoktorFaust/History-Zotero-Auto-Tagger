import type { Batch, BatchEntry, BatchStorage } from "../batch.ts";
import type { HistorySummary } from "../history/records.ts";
import { historyFingerprint } from "../history/records.ts";
import { publicationKey, isSkipped } from "../history/batch-selection.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import { publicModelIdentity, resultIdentity } from "./identity.ts";

export type Strategy = "original" | "alternative" | "merge" | "shared";
export const strategies: Record<Strategy, string> = {
  original: "Keep original classifications",
  alternative: "Use alternative classifications",
  merge: "Merge classifications",
  shared: "Keep shared classifications only",
};
export interface SavedComparison {
  version: 1;
  id: string;
  createdAt: string;
  original: string;
  alternative: string;
  publications?: string[];
  sources?: string[];
  statistics?: { libraryID: number; summary: ReturnType<typeof summarize> }[];
  strategy?: Strategy;
  operationID?: string;
  /** Hashes bind saved references to the exact reviewed source sets. */
  fingerprint: string;
}
export interface ResultProjection {
  identity: ReturnType<typeof resultIdentity>;
  publication: { id: number; libraryID: number; key: string; title: string };
  creators: string[];
  status: string;
  complete: boolean;
  stale: boolean;
  terms: string[];
  direct: string[];
  acceptedDirect: string[];
  inherited: string[];
  inheritance: Record<string, string[][]>;
  deterministic: string[] | null;
  accepted: string[] | null;
  rejected: string[];
  conflicts: string[];
  ms: number | null;
  requests: number | null;
}
export interface ComparisonRow {
  key: string;
  original?: ResultProjection;
  alternative?: ResultProjection;
  shared: string[];
  originalOnly: string[];
  alternativeOnly: string[];
  unique: number | null;
  agreement: number | null;
  limitations: string[];
  comparable: boolean;
  dimensions: Record<
    string,
    { shared: number; originalOnly: number; alternativeOnly: number }
  >;
  origins: Record<
    string,
    { shared: number; originalOnly: number; alternativeOnly: number }
  >;
}
export interface Comparison {
  original: string;
  alternative: string;
  rows: ComparisonRow[];
  summary: ReturnType<typeof summarize>;
  fingerprint: string;
}
export const canInspectComparison = (
  job: Pick<HistorySummary, "finished" | "queueState">,
) =>
  job.finished ||
  job.queueState === "paused" ||
  job.queueState === "interrupted";
export const completed = (status: string) =>
  [
    "Completed",
    "Completed with notices",
    "Completed with unresolved issues",
  ].includes(status);
export function project(
  batch: Pick<Batch, "id" | "timestamp" | "queue">,
  e: BatchEntry,
): ResultProjection {
  const result = e.proposal?.result;
  return {
    identity: resultIdentity(batch, e),
    publication: {
      id: e.id,
      libraryID: e.libraryID,
      key: e.key,
      title: e.title,
    },
    creators: [...(e.metadata?.creators ?? [])],
    status: e.status,
    complete: !!result && completed(e.status) && !e.infrastructureFailure,
    stale: !!e.history?.outdated,
    terms: [...new Set(result?.assignedTermIds ?? [])],
    direct:
      result?.terms.filter((t) => t.status === "direct").map((t) => t.termId) ??
      [],
    acceptedDirect:
      result?.terms
        .filter(
          (t) =>
            t.status === "direct" ||
            (t.status === "uncertain" &&
              e.review?.decisions.some(
                (d) => d.termId === t.termId && d.decision === "accepted",
              )),
        )
        .map((t) => t.termId) ?? [],
    inherited:
      result?.terms
        .filter((t) => t.status === "inherited")
        .map((t) => t.termId) ?? [],
    inheritance: Object.fromEntries(
      (result?.terms ?? [])
        .filter((t) => t.status === "inherited")
        .map((t) => [t.termId, t.inferencePaths]),
    ),
    deterministic: e.history?.deterministicIds ?? null,
    accepted:
      e.review && (e.review.acceptedTermIds.length || e.review.complete)
        ? [...e.review.acceptedTermIds]
        : null,
    rejected:
      e.review?.decisions
        .filter((d) => d.decision === "rejected")
        .map((d) => d.termId) ?? [],
    conflicts: result?.conflicts.map((c) => `${c.kind}: ${c.termId}`) ?? [],
    ms: e.elapsedMs ?? null,
    requests: e.proposal?.inference.requests ?? null,
  };
}
const overlap = (a: readonly string[], b: readonly string[]) => {
  const aa = new Set(a),
    bb = new Set(b);
  return {
    shared: [...aa].filter((id) => bb.has(id)),
    originalOnly: [...aa].filter((id) => !bb.has(id)),
    alternativeOnly: [...bb].filter((id) => !aa.has(id)),
  };
};
export function compareRow(
  a: ResultProjection | undefined,
  b: ResultProjection | undefined,
  engine?: VocabularyEngine,
): ComparisonRow {
  const limitations: string[] = [];
  if (!a || !b)
    limitations.push(
      "Missing result; absence is not an empty classification set.",
    );
  const sameVocabulary =
    !!a?.identity.vocabulary?.fingerprint &&
    a.identity.vocabulary.fingerprint === b?.identity.vocabulary?.fingerprint;
  if (!sameVocabulary)
    limitations.push(
      "Vocabulary identity differs or is unknown; terms are namespaced and cannot be consolidated.",
    );
  if (a && b) {
    if (a.identity.vocabulary?.version !== b.identity.vocabulary?.version)
      limitations.push("Vocabulary versions differ.");
    if (!a.complete || !b.complete)
      limitations.push(
        `Incomplete or failed result: ${a.status} / ${b.status}.`,
      );
    if (a.stale || b.stale)
      limitations.push("A source result is marked outdated.");
    if (!a.identity.metadata || a.identity.metadata !== b.identity.metadata)
      limitations.push("Publication metadata differs or is unknown.");
    if (
      !a.identity.source?.complete ||
      !b.identity.source?.complete ||
      (a.identity.source.attachmentKeys && b.identity.source.attachmentKeys
        ? JSON.stringify(a.identity.source.attachmentKeys) !==
          JSON.stringify(b.identity.source.attachmentKeys)
        : a.identity.source.fingerprint !== b.identity.source.fingerprint)
    )
      limitations.push(
        "Source document fingerprints differ or are unverifiable.",
      );
    if (!a.identity.algorithm || a.identity.algorithm !== b.identity.algorithm)
      limitations.push(
        "Classification algorithm versions differ or are unknown.",
      );
    if (!a.identity.method || a.identity.method !== b.identity.method)
      limitations.push("Classification method settings differ or are unknown.");
    // Model and endpoint differences are the object of this comparison. Compare
    // non-model method settings separately, recorded at execution time.
    if (!a.identity.settings || !b.identity.settings)
      limitations.push("Classification settings were not retained.");
  }
  const valid = !!a?.complete && !!b?.complete;
  const sets = valid
    ? overlap(
        a!.terms,
        sameVocabulary
          ? b!.terms
          : b!.terms.map(
              (id) =>
                `alternative:${b!.identity.vocabulary?.fingerprint ?? "unknown"}:${id}`,
            ),
      )
    : { shared: [], originalOnly: [], alternativeOnly: [] };
  const dimensions: ComparisonRow["dimensions"] = {};
  if (
    valid &&
    sameVocabulary &&
    engine?.identity.fingerprint === a?.identity.vocabulary?.fingerprint
  )
    for (const kind of ["shared", "originalOnly", "alternativeOnly"] as const)
      for (const id of sets[kind]) {
        const d = engine!.get(id)?.facet ?? "Unknown";
        (dimensions[d] ??= { shared: 0, originalOnly: 0, alternativeOnly: 0 })[
          kind
        ]++;
      }
  const origins: ComparisonRow["origins"] = {};
  if (valid && sameVocabulary)
    for (const origin of ["direct", "inherited", "deterministic"] as const) {
      if (!a![origin] || !b![origin]) continue;
      const s = overlap(a![origin]!, b![origin]!);
      origins[origin] = {
        shared: s.shared.length,
        originalOnly: s.originalOnly.length,
        alternativeOnly: s.alternativeOnly.length,
      };
    }
  const unique = valid
    ? sets.shared.length +
      sets.originalOnly.length +
      sets.alternativeOnly.length
    : null;
  return {
    key: publicationKey((a ?? b)!.publication),
    original: a,
    alternative: b,
    ...sets,
    unique,
    agreement:
      valid && sameVocabulary
        ? unique
          ? sets.shared.length / unique
          : 1
        : null,
    limitations,
    comparable: limitations.length === 0,
    dimensions,
    origins,
  };
}
export function summarize(rows: ComparisonRow[]) {
  const s = {
    publications: rows.length,
    compared: 0,
    identical: 0,
    discovered: 0,
    omitted: 0,
    missing: 0,
    limited: 0,
    failures: 0,
    shared: 0,
    originalOnly: 0,
    alternativeOnly: 0,
    combined: 0,
    uniqueVocabularyTerms: 0,
    averageAgreement: null as number | null,
    dimensions: {} as ComparisonRow["dimensions"],
    originalMs: 0,
    alternativeMs: 0,
    durationObserved: 0,
    originalRequests: 0,
    alternativeRequests: 0,
    requestsObserved: 0,
  };
  let agreement = 0,
    n = 0;
  const terms = new Set<string>();
  for (const r of rows) {
    if (!r.original || !r.alternative) s.missing++;
    if (r.limitations.length) s.limited++;
    if (
      (r.original && !r.original.complete) ||
      (r.alternative && !r.alternative.complete)
    )
      s.failures++;
    if (r.agreement === null) continue;
    s.compared++;
    if (!r.originalOnly.length && !r.alternativeOnly.length) s.identical++;
    if (r.alternativeOnly.length) s.discovered++;
    if (r.originalOnly.length) s.omitted++;
    s.shared += r.shared.length;
    s.originalOnly += r.originalOnly.length;
    s.alternativeOnly += r.alternativeOnly.length;
    s.combined += r.unique!;
    agreement += r.agreement;
    n++;
    for (const id of [...r.shared, ...r.originalOnly, ...r.alternativeOnly])
      terms.add(`${r.original!.identity.vocabulary!.fingerprint}:${id}`);
    for (const [d, counts] of Object.entries(r.dimensions)) {
      const target = (s.dimensions[d] ??= {
        shared: 0,
        originalOnly: 0,
        alternativeOnly: 0,
      });
      for (const k of ["shared", "originalOnly", "alternativeOnly"] as const)
        target[k] += counts[k];
    }
    if (r.original!.ms !== null && r.alternative!.ms !== null) {
      s.durationObserved++;
      s.originalMs += r.original!.ms;
      s.alternativeMs += r.alternative!.ms;
    }
    if (r.original!.requests !== null && r.alternative!.requests !== null) {
      s.requestsObserved++;
      s.originalRequests += r.original!.requests;
      s.alternativeRequests += r.alternative!.requests;
    }
  }
  s.uniqueVocabularyTerms = terms.size;
  s.averageAgreement = n ? agreement / n : null;
  return s;
}
export function comparison(
  original: string,
  alternative: string,
  a: Map<string, ResultProjection>,
  b: Map<string, ResultProjection>,
  engine?: VocabularyEngine,
  scope?: Set<string>,
): Comparison {
  const keys = new Set([...a.keys(), ...b.keys()]);
  const rows = [...keys]
    .filter((k) => !scope || scope.has(k))
    .map((k) => compareRow(a.get(k), b.get(k), engine));
  return {
    original,
    alternative,
    rows,
    summary: summarize(rows),
    fingerprint: historyFingerprint(
      rows.map((r) => [
        r.key,
        ...[r.original, r.alternative].map((result) => {
          if (!result?.identity.source) return result;
          const { fingerprint, complete } = result.identity.source;
          return {
            ...result,
            identity: { ...result.identity, source: { fingerprint, complete } },
          };
        }),
      ]),
    ),
  };
}
/** Stream ordinary records once per chosen job; never inspect diagnostic files. */
export async function loadResults(
  storage: BatchStorage,
  summary: HistorySummary,
  visited = new Set<string>(),
): Promise<Map<string, ResultProjection>> {
  if (visited.has(summary.id))
    throw new Error(
      "Cyclic reused-result references; comparison is unavailable.",
    );
  visited = new Set([...visited, summary.id]);
  const map = new Map<string, ResultProjection>();
  const summaryEntries = new Map(
    summary.entries.map((e) => [publicationKey(e), e]),
  );
  const reused = new Map<string, string[]>();
  const add = (entry: BatchEntry) => {
    if (isSkipped(entry.status)) {
      if (entry.previousClassification) {
        const id = entry.previousClassification.jobID;
        const keys = reused.get(id) ?? [];
        keys.push(publicationKey(entry));
        reused.set(id, keys);
      }
      return;
    }
    const indexed = summaryEntries.get(publicationKey(entry));
    const value = project(summary, entry);
    value.identity.source = indexed?.sourceSnapshot ?? value.identity.source;
    value.identity.model ??= publicModelIdentity(summary.modelIdentity);
    if (indexed?.outdated) value.stale = true;
    map.set(publicationKey(entry), value);
  };
  if (storage.statistics) {
    for await (const row of storage.statistics(summary.id))
      if (!row.unavailable) add(row.entry);
  } else {
    const b = await storage.load?.(summary.id);
    if (!b) throw new Error("Saved classification results are unavailable.");
    for (const e of b.entries) add(e);
  }
  if (reused.size) {
    const summaries = (await storage.summaries?.()) ?? [];
    for (const [id, keys] of reused) {
      const source = summaries.find((j) => j.id === id);
      if (!source) continue;
      const results = await loadResults(storage, source, visited);
      for (const key of keys) {
        const result = results.get(key);
        if (result) map.set(key, result);
      }
    }
  }
  return map;
}
/** Validation uses accepted source roots and the established vocabulary evaluator.
 * Closure outside the selected set is a conflict, never an invented assignment. */
export function consolidate(
  row: ComparisonRow,
  strategy: Strategy,
  engine: VocabularyEngine,
) {
  const conflicts = [...row.limitations];
  const a = row.original,
    b = row.alternative;
  if (
    !a ||
    !b ||
    !row.comparable ||
    engine.identity.fingerprint !== a.identity.vocabulary?.fingerprint
  )
    conflicts.push(
      "Consolidation requires complete, compatible results and the active exact vocabulary.",
    );
  if (!a?.accepted || !b?.accepted)
    conflicts.push(
      "Review and explicitly accept source classifications before consolidation.",
    );
  const aa = new Set(a?.accepted ?? []),
    bb = new Set(b?.accepted ?? []);
  const ids =
    strategy === "original"
      ? [...aa]
      : strategy === "alternative"
        ? [...bb]
        : strategy === "merge"
          ? [...new Set([...aa, ...bb])]
          : [...aa].filter((id) => bb.has(id));
  const wanted = new Set(ids),
    roots = new Set([
      ...(strategy === "alternative" ? [] : (a?.acceptedDirect ?? [])),
      ...(strategy === "original" ? [] : (b?.acceptedDirect ?? [])),
    ]);
  const rejected =
    strategy === "original"
      ? (a?.rejected ?? [])
      : strategy === "alternative"
        ? (b?.rejected ?? [])
        : [...(a?.rejected ?? []), ...(b?.rejected ?? [])];
  if (ids.some((id) => rejected.includes(id)))
    conflicts.push(
      "An accepted classification conflicts with an explicit source rejection.",
    );
  if (a?.conflicts.length || b?.conflicts.length)
    conflicts.push(
      "Source classification validation conflicts require individual review.",
    );
  if (a) {
    const result = engine.evaluate({
      publication: a.publication,
      decisions: ids.map((termId) => ({
        termId,
        status: "direct",
        rationale: "Accepted saved classification",
        evidence: [],
      })),
    });
    if (
      result.invalidIds.length ||
      result.conflicts.length ||
      result.assignedTermIds.some((id) => !wanted.has(id)) ||
      ids.some((id) => !result.assignedTermIds.includes(id))
    )
      conflicts.push(
        "Selected classifications violate hierarchy, implication or vocabulary constraints; no assignments added automatically.",
      );
  }
  const provenance = Object.fromEntries(
    ids.map((id) => [
      id,
      [
        aa.has(id) ? a!.identity.jobID : null,
        bb.has(id) ? b!.identity.jobID : null,
      ].filter((x): x is string => x !== null),
    ]),
  );
  return {
    ids,
    direct: ids.filter((id) => roots.has(id)),
    inherited: ids.filter((id) => !roots.has(id)),
    provenance,
    conflicts: [...new Set(conflicts)],
  };
}
export function comparisonMatches(
  row: ComparisonRow,
  query: string,
  dimension: string,
  significant: boolean,
) {
  const p = row.original ?? row.alternative!;
  return (
    `${p.publication.title} ${p.creators.join(" ")}`
      .toLocaleLowerCase()
      .includes(query.toLocaleLowerCase()) &&
    (!dimension || !!row.dimensions[dimension]) &&
    (!significant ||
      row.limitations.length > 0 ||
      row.originalOnly.length > 0 ||
      row.alternativeOnly.length > 0)
  );
}
export function* exportComparison(
  c: Comparison,
  format: "json" | "csv",
): Generator<string> {
  if (format === "json") {
    yield JSON.stringify({
      format: "history-auto-tagger-comparison",
      version: 1,
      original: c.original,
      alternative: c.alternative,
      fingerprint: c.fingerprint,
      summary: c.summary,
    }).slice(0, -1) + ',"publications":[';
    for (let i = 0; i < c.rows.length; i++) {
      const r = c.rows[i]!;
      yield (i ? "," : "") +
        JSON.stringify({
          publication: (r.original ?? r.alternative)!.publication,
          original: r.original?.identity ?? null,
          alternative: r.alternative?.identity ?? null,
          originalStatus: r.original?.status ?? "missing",
          alternativeStatus: r.alternative?.status ?? "missing",
          shared: r.shared,
          originalOnly: r.originalOnly,
          alternativeOnly: r.alternativeOnly,
          agreement: r.agreement,
          dimensions: r.dimensions,
          origins: r.origins,
          limitations: r.limitations,
        });
    }
    yield "]}";
  } else {
    const csv = (v: unknown) => {
      let s = String(typeof v === "object" ? JSON.stringify(v) : (v ?? ""));
      if (/^[=+@\-\t\r]/u.test(s)) s = "'" + s;
      return '"' + s.replaceAll('"', '""') + '"';
    };
    yield "rowType,original,alternative,libraryID,key,title,shared,originalOnly,alternativeOnly,agreement,limitations,originalIdentity,alternativeIdentity,summary\r\n";
    yield [
      "summary",
      c.original,
      c.alternative,
      "",
      "",
      "",
      [],
      [],
      [],
      null,
      [],
      null,
      null,
      c.summary,
    ]
      .map(csv)
      .join(",") + "\r\n";
    for (const r of c.rows) {
      const p = (r.original ?? r.alternative)!.publication;
      yield [
        "publication",
        c.original,
        c.alternative,
        p.libraryID,
        p.key,
        /^[=+@\-]/u.test(p.title) ? "'" + p.title : p.title,
        r.shared,
        r.originalOnly,
        r.alternativeOnly,
        r.agreement,
        r.limitations,
        r.original?.identity ?? null,
        r.alternative?.identity ?? null,
        "",
      ]
        .map(csv)
        .join(",") + "\r\n";
    }
  }
}
