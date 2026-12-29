import { build } from "esbuild";
import { verifyProductionInputs, verifyProductionXpi } from "./verify-xpi.mjs";
import { retainXpi } from "./retain-xpi.mjs";
import { zipSync } from "fflate";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import process from "node:process";
import console from "node:console";

const root = fileURLToPath(new URL("..", import.meta.url));
const dev = process.argv.includes("--dev");
const mode = dev ? "development" : "production";
const manifest = JSON.parse(
  await readFile(join(root, "plugin/manifest.json"), "utf8"),
);
const packageInfo = JSON.parse(
  await readFile(join(root, "package.json"), "utf8"),
);
if (manifest.version !== packageInfo.version)
  throw new Error("Package and manifest version differ");

const bundle = await build({
  entryPoints: [join(root, "src/bootstrap.ts")],
  define: { __BUILD_PLUGIN_VERSION__: JSON.stringify(manifest.version) },
  bundle: true,
  write: false,
  metafile: true,
  platform: "browser",
  format: "iife",
  globalName: "HistoryAutoTagger",
  target: "firefox153",
  sourcemap: dev ? "inline" : false,
  minify: !dev,
  legalComments: "none",
  footer: {
    js: "function startup(data, reason) { return HistoryAutoTagger.startup(data, reason); }\nfunction shutdown(data, reason) { return HistoryAutoTagger.shutdown(data, reason); }",
  },
});

const settingsBundle = await build({
  entryPoints: [join(root, "src/zotero/preferences.ts")],
  bundle: true,
  write: false,
  metafile: true,
  platform: "browser",
  format: "iife",
  globalName: "HistoryAutoTaggerSettings",
  target: "firefox153",
  sourcemap: dev ? "inline" : false,
  minify: !dev,
  legalComments: "none",
});

if (!dev) {
  verifyProductionInputs(root, bundle.metafile.inputs);
  verifyProductionInputs(root, settingsBundle.metafile.inputs);
}

const files = {
  LICENSE: await readFile(join(root, "LICENSE")),
  "LICENSES/CC-BY-4.0.txt": await readFile(
    join(root, "LICENSES/CC-BY-4.0.txt"),
  ),
  "LICENSING.md": await readFile(join(root, "LICENSING.md")),
  "THIRD-PARTY-NOTICES.md": await readFile(
    join(root, "THIRD-PARTY-NOTICES.md"),
  ),
  "content/preferences.js": settingsBundle.outputFiles[0].contents,
  "bootstrap.js": bundle.outputFiles[0].contents,
  "manifest.json": await readFile(join(root, "plugin/manifest.json")),
  "vocabulary/scholarly-vocabulary.json": await readFile(
    join(root, "vocabulary/scholarly-vocabulary.json"),
  ),
  "content/review.xhtml": await readFile(
    join(root, "plugin/content/review.xhtml"),
  ),
  "content/review.css": await readFile(join(root, "plugin/content/review.css")),
  "prefs.js": await readFile(join(root, "plugin/prefs.js")),
  "content/preferences.xhtml": await readFile(
    join(root, "plugin/content/preferences.xhtml"),
  ),
};

const unpacked = join(root, "build", mode);
for (const [relative, contents] of Object.entries(files)) {
  const destination = join(unpacked, relative);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, contents);
}

// Explicit package contents, fixed timestamps and sorted paths give deterministic XPIs.
const entries = Object.fromEntries(
  Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
);
const xpi = zipSync(entries, { mtime: new Date(2000, 0, 1), level: 9 });
if (!dev) verifyProductionXpi(xpi, manifest.version);
const output = join(
  root,
  "dist",
  `history-zotero-auto-tagger-${manifest.version}${dev ? "-dev" : ""}.xpi`,
);
await mkdir(dirname(output), { recursive: true });
const created = await retainXpi(output, xpi);
console.log(`${created ? "Built" : "Retained identical"} ${mode}: ${output}`);
