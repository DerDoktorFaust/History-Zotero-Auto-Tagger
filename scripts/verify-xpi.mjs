import { createHash } from "node:crypto";
import { pluginId, updateUrl, zoteroSupport } from "./update-policy.mjs";
import { unzipSync, strFromU8 } from "fflate";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, relative, isAbsolute } from "node:path";
import process from "node:process";
import console from "node:console";

export const productionMembers = [
  "LICENSE",
  "LICENSES/CC-BY-4.0.txt",
  "LICENSING.md",
  "THIRD-PARTY-NOTICES.md",
  "bootstrap.js",
  "content/preferences.js",
  "content/preferences.xhtml",
  "content/review.css",
  "content/review.xhtml",
  "manifest.json",
  "prefs.js",
  "vocabulary/scholarly-vocabulary.json",
].sort();

// Local checks report member/rule only, never matched private values.
const rules = [
  [
    "personal-path",
    /(?:\/Users\/|\/home\/|\/Volumes\/|[a-z]:[\\/]+Users[\\/]+)[^\s"'<>]+/iu,
  ],
  ["source-map", /sourceMappingURL\s*=|sourceURL\s*=|"sourcesContent"\s*:/u],
  ["private-key", /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/u],
  [
    "provider-secret",
    /\b(?:sk-[a-zA-Z0-9_-]{16,}|gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,})\b/u,
  ],
  [
    "literal-credential",
    /["']?(?:api[_-]?key|token|password|authorization)["']?\s*[:=]\s*["'][^"'\s]{8,}["']/iu,
  ],
  ["bearer-secret", /["'`]Bearer\s+[A-Za-z0-9._~+/:-]{8,}=*["'`]/u],
  [
    "private-configuration",
    /https?:\/\/(?:10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|\[f[cd][0-9a-f]{2}:)[^\s"'<>]*/iu,
  ],
  [
    "saved-configuration",
    /"(?:connections|semanticConnection|encryptedCredentials)"\s*:\s*(?:[\[{]|"[^"\n]{8,}")|"activeId"\s*:\s*"[^"\n]+"\s*,\s*"profiles"\s*:/u,
  ],
  [
    "private-artifact",
    /(?:local-data[\\/]|history-auto-tagger-batch-[a-z0-9-]+-diagnostics\.json|"(?:encryptedCredentials|documentVectors|passageVectors|compactDiagnostics)"\s*:\s*[\[{])/u,
  ],
  [
    "native-harness",
    /(?:phase\d+[a-z0-9]*-native-(?:loader|error)|__AUTO_TAGGER_NATIVE|assertLiveIsolation|native-readiness-8a|tests\/live-(?:application|batch|benchmark|dimensions|review|semantic))/u,
  ],
];
export function verifyProductionInputs(root, inputs) {
  for (const input of Object.keys(inputs)) {
    const path = relative(root, resolve(root, input));
    if (
      isAbsolute(path) ||
      !/^src[\\/].+\.ts$/u.test(path) ||
      path.includes("..")
    )
      throw new Error(
        "Production bundle imports a file outside the application source allowlist.",
      );
  }
}

/** Inspect actual ZIP bytes, independent of filename, staging directory or gitignore. */
export function verifyProductionXpi(bytes, expectedVersion) {
  const seen = new Set();
  let total = 0;
  const files = unzipSync(bytes, {
    filter(file) {
      total += file.originalSize;
      if (
        seen.has(file.name) ||
        file.originalSize > 20 * 1024 * 1024 ||
        total > 40 * 1024 * 1024
      )
        throw new Error("Production XPI has duplicate or oversized members.");
      seen.add(file.name);
      return true;
    },
  });
  const names = Object.keys(files).sort();
  if (JSON.stringify(names) !== JSON.stringify(productionMembers))
    throw new Error("Production XPI has unexpected or missing members.");
  const manifest = JSON.parse(strFromU8(files["manifest.json"]));
  if (!expectedVersion || manifest.version !== expectedVersion)
    throw new Error(
      "Production XPI version differs from the requested candidate.",
    );
  const zotero = manifest.applications?.zotero;
  if (
    manifest.manifest_version !== 2 ||
    zotero?.id !== pluginId ||
    zotero.update_url !== updateUrl ||
    !Object.entries(zoteroSupport).every(
      ([key, value]) => zotero[key] === value,
    )
  )
    throw new Error(
      "Production XPI has incorrect Zotero identity, compatibility range or update URL.",
    );
  for (const [name, contents] of Object.entries(files)) {
    const text = strFromU8(contents);
    // Decode literal JS/JSON escapes as well as scanning the original bytes.
    const decoded = text.replace(
      /\\u([a-f\d]{4})|\\x([a-f\d]{2})/giu,
      (_match, unicode, hex) =>
        String.fromCharCode(parseInt(unicode ?? hex, 16)),
    );
    for (const [rule, pattern] of rules)
      if (pattern.test(text) || pattern.test(decoded))
        throw new Error(`Production XPI rejected: ${name} (${rule}).`);
  }
  return {
    version: manifest.version,
    members: names,
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [path, version] = process.argv.slice(2);
  if (!path || !version)
    throw new Error("Usage: node scripts/verify-xpi.mjs PATH VERSION");
  console.log(
    JSON.stringify(verifyProductionXpi(await readFile(path), version), null, 2),
  );
}
