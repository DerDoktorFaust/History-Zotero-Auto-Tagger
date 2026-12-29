import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { retainXpi } from "../scripts/retain-xpi.mjs";

test("versioned XPIs are created once, identical bytes reused and differing bytes refused", async () => {
  const directory = await mkdtemp(join(tmpdir(), "retain-xpi-"));
  const path = join(directory, "plugin-1.2.3.xpi");
  const original = new Uint8Array([1, 2, 3]);
  try {
    assert.equal(await retainXpi(path, original), true);
    assert.equal(await retainXpi(path, original), false);
    await assert.rejects(
      retainXpi(path, new Uint8Array([4, 5, 6])),
      /not overwritten/,
    );
    assert.deepEqual(new Uint8Array(await readFile(path)), original);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("concurrent differing builds cannot overwrite the first retained XPI", async () => {
  const directory = await mkdtemp(join(tmpdir(), "retain-xpi-race-"));
  const path = join(directory, "plugin-1.2.3.xpi");
  try {
    const results = await Promise.allSettled([
      retainXpi(path, new Uint8Array([1, 2, 3])),
      retainXpi(path, new Uint8Array([4, 5, 6])),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(results.filter((r) => r.status === "rejected").length, 1);
    assert.ok(
      ["1,2,3", "4,5,6"].includes([...(await readFile(path))].join(",")),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
