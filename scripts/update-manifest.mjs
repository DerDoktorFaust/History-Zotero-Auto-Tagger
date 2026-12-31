import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";
import process from "node:process";
import console from "node:console";
import { verifyProductionXpi } from "./verify-xpi.mjs";
import {
  readUpdateEntries,
  releaseAssetUrl,
  zoteroSupport,
} from "./update-policy.mjs";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Called after a maintainer publishes the release and its versioned asset. */
export async function updateManifest(
  path,
  bytes,
  version,
  download = globalThis.fetch,
) {
  const update_link = releaseAssetUrl(version);
  const verified = verifyProductionXpi(bytes, version);
  const response = await download(update_link, {
    signal: globalThis.AbortSignal.timeout(60_000),
    cache: "no-store",
  });
  if (!response.ok || !response.url.startsWith("https://"))
    throw new Error(
      `Public release asset could not be verified (HTTP ${response.status}).`,
    );
  const published = new Uint8Array(await response.arrayBuffer());
  const digest = verified.sha256;
  if (published.length !== verified.bytes || sha256(published) !== digest)
    throw new Error(
      "Published release asset differs from the verified production XPI.",
    );

  const lock = join(dirname(path), ".updates-json-write");
  await mkdir(lock);
  try {
    const manifest = JSON.parse(await readFile(path, "utf8"));
    const entries = readUpdateEntries(manifest);
    const update_hash = `sha256:${digest}`;
    const existing = entries.find((entry) => entry.version === version);
    if (existing) {
      if (existing.update_hash !== update_hash)
        throw new Error("Refusing to replace an advertised release checksum.");
      return { version, update_link, update_hash, changed: false };
    }

    entries.push({
      version,
      update_link,
      update_hash,
      applications: { zotero: zoteroSupport },
    });
    const temporary = join(lock, "updates.json");
    await writeFile(temporary, JSON.stringify(manifest, null, 2) + "\n");
    await rename(temporary, path);
    return { version, update_link, update_hash, changed: true };
  } finally {
    await rm(lock, { recursive: true });
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [path, version, ...extra] = process.argv.slice(2);
  if (!path || !version || extra.length)
    throw new Error("Usage: npm run release:update-manifest -- PATH VERSION");
  const manifest = fileURLToPath(new URL("../updates.json", import.meta.url));
  console.log(
    JSON.stringify(
      await updateManifest(manifest, await readFile(path), version),
      null,
      2,
    ),
  );
}
