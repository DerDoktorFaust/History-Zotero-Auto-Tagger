import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  VocabularyEngine,
  VocabularyLoader,
} from "../src/vocabulary/engine.ts";
import { normalize } from "../src/vocabulary/normalization.ts";
import { vocabularyDiagnostic } from "../src/vocabulary/diagnostics.ts";
import type { Assessment } from "../src/vocabulary/classification.ts";

const source = readFileSync(
  new URL("../vocabulary/scholarly-vocabulary.json", import.meta.url),
  "utf8",
);
const engine = new VocabularyEngine(source);
const publication = {
  id: 1,
  libraryID: 1,
  key: "TEST0001",
  title: "Synthetic publication",
};
const decision = (
  termId: string,
  status: Assessment["status"] = "direct",
  rationale = "Scholar's assessment",
): Assessment => ({ termId, status, evidence: ["p. 42"], rationale });
const evaluate = (...decisions: Assessment[]) =>
  engine.evaluate({ publication, decisions });

test("loads exact release, immutable index, controlled names and relationships", () => {
  assert.equal(engine.vocabulary.vocabulary_version, "0.2.5");
  assert.equal(engine.vocabulary.schema_version, "1.1.0");
  assert.equal(engine.vocabulary.term_count, 1562);
  assert.equal(engine.vocabulary.facets.length, 11);
  assert.equal(engine.vocabulary.contextual_search_expressions.length, 46);
  assert.equal(engine.lookup("  ＢＡＹＥＲＮ \t")?.id, "geo.bavaria");
  assert.equal(
    engine.lookup("RASSISCH DEFINIERTE STAATSBÜRGERSCHAFT")?.id,
    "subject.racial-citizenship",
  );
  assert.equal(normalize("Straße\u0085Σς"), "strasse σσ");
  assert.equal(engine.lookup("SS")?.id, "actor.ss");
  assert.equal(engine.lookup("Britain"), undefined);
  assert.equal(
    engine.contextualLookup("  Britain ")?.candidate_term_ids.length,
    4,
  );
  assert.ok(
    engine
      .relationships("geo.bavaria")
      ?.implies.some((t) => t.id === "geo.germany"),
  );
  assert.ok(engine.narrower("geo.germany").some((t) => t.id === "geo.bavaria"));
  assert.ok(engine.facet("geography").length > 100);
  assert.ok(Object.isFrozen(engine.get("geo.bavaria")?.implies));
});

test("invalid structural changes fail closed", () => {
  const changes = [
    (v) => {
      v.schema_version = "99";
    },
    (v) => {
      delete v.terms[0].id;
    },
    (v) => {
      v.terms[0].id = v.terms[1].id;
    },
    (v) => {
      v.terms[0].label = v.terms[1].label.toUpperCase();
    },
    (v) => {
      v.terms[0].aliases = ["BAYERN"];
    },
    (v) => {
      v.terms[0].facet = "absent";
    },
    (v) => {
      v.terms[0].broader = ["geo.nonexistent"];
    },
    (v) => {
      v.terms[0].implies = ["geo.bavaria"];
    },
    (v) => {
      v.terms[0].related = ["geo.bavaria"];
    },
    (v) => {
      v.terms[0].geographical_scope = ["subject.racial-citizenship"];
    },
    (v) => {
      v.terms[0].broader = [v.terms[1].id];
      v.terms[0].implies = [v.terms[1].id];
      v.terms[1].broader = [v.terms[0].id];
      v.terms[1].implies = [v.terms[0].id];
    },
    (v) => {
      v.contextual_search_expressions[0].candidate_term_ids = ["invalid"];
    },
    (v) => {
      v.contextual_search_expressions[0].expression = "Bayern";
    },
    (v) => {
      v.terms.find((t) => t.id === "chrono.1940s").historical_dates.start.year =
        0;
    },
    (v) => {
      v.term_count--;
    },
  ];
  for (const change of changes) {
    const v = JSON.parse(source);
    change(v);
    assert.throws(
      () => new VocabularyEngine(JSON.stringify(v)),
      /Invalid vocabulary/,
    );
  }
  assert.throws(() => new VocabularyEngine("not json"));
  assert.throws(
    () =>
      new VocabularyEngine(
        source.replace(
          '"schema_version":',
          '"schema_version":"1.1.0","schema_version":',
        ),
      ),
    /duplicate JSON object key/,
  );
});

test("loader reads once and exposes a safe error state", async () => {
  let reads = 0;
  const loader = new VocabularyLoader();
  const first = loader.load(async () => {
    reads++;
    return source;
  });
  assert.equal(
    loader.load(async () => {
      throw new Error("unexpected");
    }),
    first,
  );
  assert.equal((await first).status, "ready");
  assert.equal(reads, 1);
  const invalid = await new VocabularyLoader().load(async () => "{}");
  assert.equal(invalid.status, "invalid");
  assert.match(vocabularyDiagnostic(invalid, "Bayern"), /validation failed/);
});

test("free text retains ambiguity, original acronym case and Unicode boundaries", () => {
  const signals = engine.retrieval.matchText(
    "Bayern, bayerns, Volksgemeinschaft; Flucht und Vertreibung. SS SA NSDAP BIS WHO UN. bayern.",
  );
  const byName = new Map(signals.map((s) => [s.expression, s]));
  assert.equal(byName.get("Bayern")?.occurrences, 2);
  assert.equal(byName.get("Volksgemeinschaft")?.kind, "contextual");
  assert.equal(byName.get("Volksgemeinschaft")?.candidateTermIds.length, 2);
  assert.equal(
    byName.get("Flucht und Vertreibung")?.candidateTermIds.length,
    3,
  );
  for (const word of ["SS", "SA", "NSDAP", "BIS", "WHO", "UN"])
    assert.ok(byName.get(word)?.caseSensitive, word);
  const lower = engine.retrieval.matchText(
    "ss sa nsdap bis who un SSX αSS X_Bayern bayerns",
  );
  for (const word of ["SS", "SA", "NSDAP", "BIS", "WHO", "UN", "Bayern"])
    assert.ok(!lower.some((s) => s.expression === word), word);
  assert.ok(
    engine.retrieval
      .matchText("Rassisch definierte Staatsbürgerschaft")
      .some((s) => s.candidateTermIds.includes("subject.racial-citizenship")),
  );
});

test("actual transitive inheritance obeys explicit implies relationships", () => {
  const result = evaluate(decision("geo.bavaria"));
  assert.deepEqual(result.assignedTermIds, [
    "geo.bavaria",
    "geo.central-europe",
    "geo.europe",
    "geo.germany",
  ]);
  assert.deepEqual(
    result.terms.find((t) => t.termId === "geo.europe")?.inferencePaths,
    [["geo.bavaria", "geo.germany", "geo.central-europe", "geo.europe"]],
  );
  for (const [label, expected] of [
    ["Eastern Front (Second World War)", ["Second World War"]],
    ["1940s", ["20th Century"]],
    ["Racial Citizenship", ["Citizenship", "Race"]],
    ["Silesia", []],
    ["Prussia", ["Europe"]],
    ["National Socialism", []],
  ] as [string, string[]][]) {
    const id = engine.lookup(label)!.id;
    const inherited = evaluate(decision(id))
      .terms.filter((t) => t.status === "inherited")
      .map((t) => engine.get(t.termId)!.label);
    for (const name of expected) assert.ok(inherited.includes(name));
    if (!expected.length)
      assert.ok(
        !inherited.some((name) =>
          ["Germany", "Poland", "Fascism", "Nazi Period"].includes(name),
        ),
      );
  }
});

test("geographic discovery inherits the closest safe frame and preserves historical identities", () => {
  const cases = [
    ["united-states", "north-america", "americas"],
    ["france", "western-europe", "europe"],
    ["india", "south-asia", "asia"],
    ["afghanistan", "south-asia", "asia"],
    ["anatolia", "west-asia", "asia"],
    ["anatolia", "middle-east"],
    ["prussia", "europe"],
    ["holy-roman-empire", "europe"],
    ["austria-hungary", "europe"],
    ["austrian-empire", "europe"],
    ["habsburg-monarchy", "europe"],
    ["kingdom-of-hungary", "europe"],
    ["polish-lithuanian-commonwealth", "europe"],
    ["qing-empire", "asia"],
    ["german-empire", "germany", "central-europe", "europe"],
    [
      "federal-republic-of-germany-state",
      "germany",
      "central-europe",
      "europe",
    ],
    ["german-democratic-republic-state", "germany", "central-europe", "europe"],
    ["german-east-africa", "east-africa", "africa"],
    ["german-south-west-africa", "southern-africa", "africa"],
    ["british-india", "south-asia", "asia"],
    ["silesia", "central-europe", "europe"],
    ["breslau", "silesia", "central-europe", "europe"],
    ["danzig", "baltic-region", "europe"],
    ["east-prussia", "baltic-region", "europe"],
    ["kaliningrad", "baltic-region", "europe"],
    ["konigsberg", "baltic-region", "europe"],
  ].map((chain) => chain.map((id) => `geo.${id}`));
  for (const root of new Set(cases.map(([root]) => root!))) {
    const paths = cases.filter((p) => p[0] === root);
    const result = evaluate(decision(root));
    assert.deepEqual(result.assignedTermIds, [...new Set(paths.flat())].sort());
    assert.equal(result.terms.find((t) => t.termId === root)?.status, "direct");
    for (const path of paths)
      assert.deepEqual(
        result.terms.find((t) => t.termId === path.at(-1))?.inferencePaths,
        [path],
      );
  }
  for (const id of [
    "assyrian-empire",
    "carthage",
    "british-empire",
    "german-colonial-empire",
    "french-colonial-empire",
    "spanish-empire",
    "ottoman-empire",
    "mongol-empire",
    "soviet-union",
    "russia",
    "turkey",
    "istanbul",
    "caucasus",
  ]) {
    const root = `geo.${id}`;
    assert.deepEqual(evaluate(decision(root)).assignedTermIds, [root]);
  }
  assert.deepEqual(evaluate(decision("geo.puerto-rico")).assignedTermIds, [
    "geo.americas",
    "geo.caribbean",
    "geo.latin-america",
    "geo.puerto-rico",
  ]);
});

test("every geographic hierarchy is acyclic and evaluates exactly its explicit implication closure", () => {
  const geography = new Map(engine.facet("geography").map((t) => [t.id, t]));
  function ancestors(
    id: string,
    edge: "broader" | "implies",
    path: readonly string[] = [],
  ): string[] {
    assert.ok(!path.includes(id), `${edge} cycle through ${id}`);
    const term = geography.get(id);
    assert.ok(term, `Invalid geographic ${edge} target ${id}`);
    return term[edge].flatMap((parent) => [
      parent,
      ...ancestors(parent, edge, [...path, id]),
    ]);
  }
  for (const term of geography.values()) {
    ancestors(term.id, "broader");
    for (const edge of ["broader", "implies"] as const) {
      assert.equal(new Set(term[edge]).size, term[edge].length);
      for (const parent of term[edge])
        assert.ok(
          !term[edge].some(
            (other) =>
              other !== parent && ancestors(other, edge).includes(parent),
          ),
          `Redundant ${edge} link from ${term.id} to ${parent}`,
        );
    }
    assert.ok(term.implies.every((id) => term.broader.includes(id)));
    const result = evaluate(decision(term.id));
    assert.deepEqual(
      result.assignedTermIds,
      [...new Set([term.id, ...ancestors(term.id, "implies")])].sort(),
    );
    assert.deepEqual(result.invalidIds, []);
    assert.deepEqual(result.conflicts, []);
  }
});

test("multiple paths, independent evidence, conflicts, recomputation and invalid IDs", () => {
  const direct = decision("geo.argentina");
  const america = decision("geo.americas");
  const initial = evaluate(direct, america);
  const row = initial.terms.find((t) => t.termId === "geo.americas")!;
  assert.equal(row.status, "direct");
  assert.equal(row.assessments[0], america);
  assert.equal(row.inferencePaths.length, 2);
  const blocked = evaluate(
    direct,
    america,
    decision("geo.latin-america", "uncertain"),
    decision("geo.south-america", "rejected"),
    decision("not-an-id"),
  );
  assert.equal(blocked.conflicts.length, 2);
  assert.deepEqual(blocked.invalidIds, ["not-an-id"]);
  assert.equal(
    blocked.terms.find((t) => t.termId === "geo.americas")?.inferencePaths
      .length,
    0,
  );
  assert.ok(blocked.assignedTermIds.includes("geo.americas"));
  const alternative = evaluate(
    direct,
    decision("geo.latin-america", "uncertain"),
  );
  assert.equal(
    alternative.terms.find((t) => t.termId === "geo.americas")?.inferencePaths
      .length,
    1,
  );
  const recomputed = evaluate(america);
  assert.deepEqual(recomputed.assignedTermIds, ["geo.americas"]);
  assert.deepEqual(recomputed.terms[0]?.inferencePaths, []);
  const disagreement = evaluate(direct, decision("geo.argentina", "rejected"));
  assert.deepEqual(disagreement.assignedTermIds, []);
  assert.equal(disagreement.conflicts[0]?.kind, "review-disagreement");
});

test("explicit calendar bins distinguish eras, decades and named historical periods", () => {
  const labels = (year: number, era: "BCE" | "CE") =>
    engine.calendarCandidates({ year, era }).map((c) => c.term.label);
  assert.deepEqual(labels(5001, "BCE"), ["Before 5000 BCE"]);
  assert.deepEqual(labels(5000, "BCE"), ["50th Century BCE"]);
  assert.deepEqual(labels(100, "BCE"), ["1st Century BCE"]);
  assert.deepEqual(labels(1, "CE"), ["1st Century"]);
  assert.deepEqual(labels(99, "CE"), ["1st Century"]);
  assert.deepEqual(labels(100, "CE"), ["2nd Century"]);
  assert.deepEqual(labels(1940, "CE"), ["20th Century", "1940s"]);
  assert.deepEqual(labels(1950, "CE"), ["20th Century", "1950s"]);
  assert.deepEqual(labels(2100, "CE"), []);
  assert.throws(() => labels(0, "CE"));
  assert.throws(() =>
    engine.calendarCandidates({ year: 1, era: "CE" }, { year: 1, era: "BCE" }),
  );
  assert.equal(
    engine.calendarCandidates({ year: 1, era: "BCE" }, { year: 1, era: "CE" })
      .length,
    2,
  );
  assert.ok(
    !evaluate(
      decision(engine.lookup("Second World War")!.id),
    ).assignedTermIds.some((id) => id.startsWith("chrono.")),
  );
});

test("deterministic ranked candidates, facets, broader search and compact guidance", () => {
  const query = "Racial Citizenship Bayern Volksgemeinschaft";
  const first = engine.retrieval.search(query, { limit: 3 });
  assert.deepEqual(first, engine.retrieval.search(query, { limit: 3 }));
  const all = engine.retrieval.search(query, { limit: 1556 });
  const second = engine.retrieval.search(query, {
    limit: 3,
    offset: first.nextOffset!,
  });
  assert.deepEqual(
    [...first.candidates, ...second.candidates],
    all.candidates.slice(0, 6),
  );
  assert.ok(all.candidates.some((c) => c.id === "subject.racial-citizenship"));
  assert.ok(
    engine.retrieval
      .search(query, { facets: ["geography"] })
      .candidates.every((c) => c.facet === "geography"),
  );
  const expanded = engine.retrieval.search("Bayern", {
    expand: true,
    limit: 1556,
  });
  assert.ok(
    expanded.candidates
      .find((c) => c.id === "geo.germany")
      ?.relationshipMatches.some((r) => r.from === "geo.bavaria"),
  );
  const compact = engine.compact([
    "concept.volksgemeinschaft",
    "geo.bavaria",
    "actor.ss",
  ]);
  assert.equal(compact.facets.length, 3);
  assert.ok(
    compact.contextual_search_expressions
      .find((c) => c.expression === "Volksgemeinschaft")
      ?.candidate_term_ids.includes("concept.national-community"),
  );
  assert.ok(
    compact.facets
      .find((f) => f.id === "institution")
      ?.terms.every((t) => !("scope_note" in t)),
  );
  assert.ok(JSON.stringify(engine.compact()).length < source.length);
  assert.throws(() => engine.compact(["invalid"]));
  assert.match(
    vocabularyDiagnostic({ status: "ready", engine }, "inherit: Bayern"),
    /Bavaria → Germany → Central Europe → Europe/,
  );
});
