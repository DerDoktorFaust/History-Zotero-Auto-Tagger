import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { test } from "node:test";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  symlink,
  link,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createSnapshot,
  verifySnapshot,
  verifySourceContent,
} from "../scripts/public-source.mjs";
import { validateTestPolicy, loadTestPolicy } from "../scripts/zotero-test.mjs";

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "source-boundary-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, "project");
  await mkdir(join(root, "config"), { recursive: true });
  await writeFile(
    join(root, "config/public-AGENTS.md"),
    "Generic safety instructions\n",
  );
  const files = {
    "AGENTS.md": "config/public-AGENTS.md",
    "config/public-AGENTS.md": "config/public-AGENTS.md",
    "config/public-source.json": "config/public-source.json",
    "main.ts": "main.ts",
  };
  await writeFile(
    join(root, "config/public-source.json"),
    JSON.stringify({ schema: 1, files }),
  );
  await writeFile(join(root, "main.ts"), "export const example = 1;\n");
  await writeFile(join(root, "private-report.json"), '"private research"');
  return { dir, root, files };
}
test("8C.1.2 source snapshots are deterministic and exclude unlisted private files and history", async (t) => {
  const f = await fixture(t);
  const a = join(f.dir, "a"),
    b = join(f.dir, "b");
  assert.deepEqual(
    await createSnapshot(f.root, a),
    await createSnapshot(f.root, b),
  );
  assert.equal(
    await readFile(join(a, "AGENTS.md"), "utf8"),
    "Generic safety instructions\n",
  );
  await assert.rejects(readFile(join(a, "private-report.json")));
  await assert.rejects(createSnapshot(f.root, a), /exist/u);
  await assert.rejects(
    createSnapshot(f.root, join(f.root, "nested")),
    /outside/u,
  );
  await writeFile(join(a, "unexpected.json"), "{}");
  await assert.rejects(verifySnapshot(a), /unexpected/u);
  await rm(join(a, "unexpected.json"));
  await writeFile(join(a, "main.ts"), "changed");
  await assert.rejects(verifySnapshot(a), /digest/u);
});
test("8C.1.2 traversal, private trees and private AGENTS cannot enter the inclusion map", async (t) => {
  const f = await fixture(t);
  for (const [destination, source] of [
    ["../escape", "main.ts"],
    ["local-data/private.json", "main.ts"],
    ["main.ts", "../private.json"],
    ["AGENTS.md", "main.ts"],
    ["source.xpi", "main.ts"],
  ]) {
    await writeFile(
      join(f.root, "config/public-source.json"),
      JSON.stringify({
        schema: 1,
        files: { ...f.files, [destination]: source },
      }),
    );
    await assert.rejects(createSnapshot(f.root, join(f.dir, "rejected")));
  }
});
test("8C.1.2 links and shared source files are refused", async (t) => {
  const f = await fixture(t);
  await rm(join(f.root, "main.ts"));
  await symlink(join(f.root, "private-report.json"), join(f.root, "main.ts"));
  await assert.rejects(createSnapshot(f.root, join(f.dir, "a")), /link/u);
  await rm(join(f.root, "main.ts"));
  await link(join(f.root, "private-report.json"), join(f.root, "main.ts"));
  await assert.rejects(createSnapshot(f.root, join(f.dir, "b")), /shared/u);
});
test("8C.1.2 content checks reject owner paths, private library derivatives and actual secret shapes without echoing them", () => {
  for (const value of [
    "/Users/" + "owner/research",
    '{"collection_' + 'path":"private"}',
    "sk-" + "a".repeat(30),
  ]) {
    assert.throws(
      () => verifySourceContent("src/example.ts", Buffer.from(value)),
      (e) => !e.message.includes(value),
    );
  }
});
test("8C.1.2 local native policy requires authorization and separated canonical paths without profile access", () => {
  const fixture = {
    authorizedTestEnvironment: true,
    home: "/synthetic/home",
    registry: "/synthetic/registry",
    data: "/synthetic/test",
    productionData: "/synthetic/production",
    executable: "/synthetic/zotero",
  };
  assert.equal(validateTestPolicy(fixture).data, fixture.data);
  for (const changes of [
    { authorizedTestEnvironment: false },
    { authorizedTestEnvironment: undefined },
    { data: fixture.productionData },
    { data: fixture.productionData + "/child" },
    { registry: fixture.data },
    { data: "relative" },
    { data: "/synthetic/../unsafe" },
  ])
    assert.throws(() => validateTestPolicy({ ...fixture, ...changes }));
  assert.throws(() =>
    loadTestPolicy("/absent-synthetic-config/no-config.json"),
  );
});
