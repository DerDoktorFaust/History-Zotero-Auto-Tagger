import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { runInNewContext } from "node:vm";
import { parseTemporalExpression } from "../src/classification/temporal-scope.ts";
import { mapSubjectRanges } from "../src/classification/chronology.ts";
import { recognizePublicationTypes } from "../src/classification/publication-types.ts";
import { engine, metadata } from "./fixtures/batch.ts";
import type { CandidateRecord } from "../src/classification/adjudication.ts";
import type { Passage } from "../src/classification/evidence.ts";
const passage = (
  text: string,
  id = "scope",
  kind: Passage["kind"] = "title",
): Passage => ({ id, kind, text, location: "Synthetic parent scope" });
const claim = (range: string, extra: Record<string, unknown> = {}) => ({
  range,
  role: "principal",
  basis: "literal",
  certainty: "confident",
  scopeCertainty: "confident",
  continuity: "continuous",
  granularity: "auto",
  boundary: "inclusive",
  evidence: ["scope"],
  rationale: "Explicit substantive subject coverage in the parent publication.",
  ...extra,
});
for (const [text, start, end] of [
  ["1740s–1750s", 1740, 1759],
  ["1650s–1660s", 1650, 1669],
  ["Sixteenth and seventeenth centuries", 1501, 1700],
  ["Fifteenth century to twentieth century", 1401, 2000],
  ["16. und 17. Jahrhundert", 1501, 1700],
  ["sechzehntes und siebzehntes Jahrhundert", 1501, 1700],
  ["ca. 1742–ca. 1758", 1742, 1758],
  ["etwa 1742 bis 1758", 1742, 1758],
] as const)
  test(`8B.1.1 ordinary temporal expression: ${text}`, () => {
    const p = parseTemporalExpression(text)!;
    assert.ok(p);
    assert.equal(p.start!.year, start);
    assert.equal(p.end!.year, end);
  });
test("8B.1.1 BCE/CE order, uncertainty and conjunction safeguards", () => {
  assert.equal(parseTemporalExpression("200 BCE–100 BCE")!.start!.era, "BCE");
  assert.equal(parseTemporalExpression("100 BCE–100 CE")!.end!.era, "CE");
  for (const text of [
    "0 CE",
    "100 BCE–200 BCE",
    "Tudor period",
    "long eighteenth century",
    "1740s and 1790s",
  ])
    assert.equal(parseTemporalExpression(text), undefined);
  assert.deepEqual(
    parseTemporalExpression("sixteenth and eighteenth centuries")!.centuries,
    [16, 18],
  );
});
test("8B.1.1 equivalent century scope prose corroborates boundaries without a verbatim numeric interval", () => {
  const mapped = mapSubjectRanges([claim("1501–1700")], engine, [
    passage(
      "This study examines transformations in the sixteenth and seventeenth centuries.",
    ),
  ]);
  assert.ok(mapped.decisions.some((d) => d.termId === "chrono.16th-century"));
  assert.ok(mapped.decisions.some((d) => d.termId === "chrono.17th-century"));
  assert.ok(!mapped.decisions.some((d) => /chrono\.\d{4}s/u.test(d.termId)));
});
test("8B.1.1 disjoint explicit centuries do not fill the gap; incidental years remain excluded", () => {
  const mapped = mapSubjectRanges(
    [claim("sixteenth and eighteenth centuries")],
    engine,
    [
      passage(
        "Historical communities in the sixteenth and eighteenth centuries",
      ),
    ],
  );
  assert.ok(!mapped.decisions.some((d) => d.termId === "chrono.17th-century"));
  const incidental = mapSubjectRanges(
    [claim("1933–1945", { role: "incidental" })],
    engine,
    [passage("An incidental comparison with 1933–1945")],
  );
  assert.equal(incidental.decisions.length, 0);
});
test("8B.1.1 body introduction structure plus contributor and editor evidence protects collection", () => {
  const inv: CandidateRecord[] = [];
  recognizePublicationTypes(
    engine,
    inv,
    { ...metadata, creators: ["editor: Synthetic Editor"] },
    [
      passage(
        "With a source-driven approach, this volume is structured around chapters that examine different kinds of historical evidence.",
        "intro",
        "body",
      ),
      passage(
        "The editors and authors of this volume thank their research centre.",
        "ack",
        "body",
      ),
    ],
  );
  const c = inv.find((c) => c.id === "genre.edited-scholarly-collection")!;
  assert.ok(c);
  assert.equal(c.adjudicationStatus, "deterministic");
  assert.ok(c.protectedAdmission);
});
test("8B.1.1 embedded build version overrides stale registration metadata", async () => {
  const version = JSON.parse(await readFile("package.json", "utf8")).version;
  const bundle = await build({
    stdin: {
      contents:
        'import {pluginVersion} from "./src/version.ts"; export const version=pluginVersion("0.5.5");',
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    globalName: "VersionTest",
    define: { __BUILD_PLUGIN_VERSION__: JSON.stringify(version) },
  });
  const result = runInNewContext(
    bundle.outputFiles[0]!.text + "; VersionTest.version",
  );
  assert.equal(result, version);
});

test("8B.1.1 disjoint century evidence cannot warrant a continuous numeric bridge", () => {
  const mapped = mapSubjectRanges([claim("1501–1800")], engine, [
    passage(
      "This study examines communities in the sixteenth and eighteenth centuries.",
    ),
  ]);
  assert.equal(mapped.decisions.length, 0);
});
