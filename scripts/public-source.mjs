// Explicit source snapshot only. Never reads Git objects, profiles or ignored trees.
import { createHash } from "node:crypto";
import {
  readFile,
  writeFile,
  mkdir,
  readdir,
  lstat,
  realpath,
} from "node:fs/promises";
import { dirname, resolve, relative, isAbsolute, join, sep } from "node:path";
import { fileURLToPath, URL } from "node:url";
import process from "node:process";
import console from "node:console";

const root = fileURLToPath(new URL("..", import.meta.url));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
function safeRelative(path) {
  if (
    typeof path !== "string" ||
    !path ||
    isAbsolute(path) ||
    path.includes("\\") ||
    path.split("/").some((p) => !p || p === "." || p === "..")
  )
    throw new Error("Invalid public source path");
}
function permitted(path) {
  safeRelative(path);
  return (
    !/(?:^|\/)(?:\.git|node_modules|local-data|private|cache|dist|build|\.codex|\.agents)(?:\/|$)/u.test(
      path,
    ) &&
    !/(?:\.xpi|\.pdf|\.epub|\.sqlite\w*|\.log|\.jsonl|\.map)$/u.test(path) &&
    !/(?:^|\/)(?:live-|phase\d[^/]*-(?:native|install|benchmark)|replay-|native-readiness|stress-readiness|filing-cabinet-crosswalk)/u.test(
      path,
    )
  );
}
async function regular(base, path) {
  safeRelative(path);
  let current = base;
  for (const part of path.split("/")) {
    current = join(current, part);
    const info = await lstat(current);
    if (info.isSymbolicLink()) throw new Error(`Source link rejected: ${path}`);
  }
  const info = await lstat(current);
  if (!info.isFile() || info.nlink !== 1 || info.size > 4 * 1024 * 1024)
    throw new Error(`Nonregular, shared or oversized source file: ${path}`);
  return readFile(current);
}
export function verifySourceContent(path, bytes) {
  const text = bytes.toString("utf8");
  const decoded = text.replace(
    /\\u([a-f\d]{4})|\\x([a-f\d]{2})/giu,
    (_m, u, h) => String.fromCharCode(parseInt(u ?? h, 16)),
  );
  const rules = [
    [
      "owner-path",
      /\/(?:Users|home)\/(?!synthetic(?:\/|["'])|private(?:\/|["']))[^\s"'<>]+/u,
    ],
    [
      "library-derivative",
      /"(?:collection_path|direct_item_count|reading_state_counts)"\s*:/u,
    ],
    ["private-key", /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/u],
    [
      "provider-secret",
      /\b(?:sk-[a-zA-Z0-9_-]{16,}|gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,})\b/u,
    ],
  ];
  // Synthetic credential/PEM sentinels are confined to reviewed automated tests.
  for (const [rule, pattern] of rules) {
    if (
      path.startsWith("tests/") &&
      ["private-key", "provider-secret"].includes(rule)
    )
      continue;
    if (pattern.test(text) || pattern.test(decoded))
      throw new Error(`Public source rejected: ${path} (${rule})`);
  }
}
async function policy(base) {
  const value = JSON.parse(await regular(base, "config/public-source.json"));
  if (value.schema !== 1 || !value.files || typeof value.files !== "object")
    throw new Error("Invalid source inclusion policy");
  for (const [destination, source] of Object.entries(value.files)) {
    if (
      !permitted(destination) ||
      !permitted(source) ||
      destination === "SOURCE-MANIFEST.json"
    )
      throw new Error("Private or reserved source path in inclusion policy");
    if (destination === "AGENTS.md" && source !== "config/public-AGENTS.md")
      throw new Error(
        "Public safety instructions must use the generic template",
      );
  }
  return value;
}
async function inventory(base, path = "") {
  const paths = [];
  for (const item of await readdir(join(base, path), { withFileTypes: true })) {
    const name = path ? `${path}/${item.name}` : item.name;
    if (item.isDirectory()) paths.push(...(await inventory(base, name)));
    else paths.push(name);
  }
  return paths.sort();
}
export async function createSnapshot(base, destination) {
  const target = resolve(destination);
  // A staging folder is not a second workspace; refuse nesting in the active project.
  const parent = await realpath(dirname(target));
  const actual = join(parent, target.split(sep).at(-1));
  const rel = relative(await realpath(base), actual);
  if (!rel || (!rel.startsWith(".." + sep) && !isAbsolute(rel)))
    throw new Error("Source staging must be outside the active project");
  const inclusion = await policy(base);
  const pending = [];
  for (const [path, source] of Object.entries(inclusion.files).sort(
    ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0),
  )) {
    const bytes = await regular(base, source);
    verifySourceContent(path, bytes);
    pending.push({ path, bytes });
  }
  await mkdir(actual); // exclusive: never merge with a pre-existing staging directory
  for (const { path, bytes } of pending) {
    await mkdir(dirname(join(actual, path)), { recursive: true });
    await writeFile(join(actual, path), bytes, { flag: "wx" });
  }
  const manifest = {
    schema: 1,
    files: pending.map(({ path, bytes }) => ({
      path,
      bytes: bytes.length,
      sha256: digest(bytes),
    })),
  };
  await writeFile(
    join(actual, "SOURCE-MANIFEST.json"),
    JSON.stringify(manifest, null, 2) + "\n",
    { flag: "wx" },
  );
  return verifySnapshot(actual);
}
export async function verifySnapshot(base) {
  const manifest = JSON.parse(await regular(base, "SOURCE-MANIFEST.json"));
  const inclusion = await policy(base);
  const expected = Object.keys(inclusion.files).sort();
  if (
    manifest.schema !== 1 ||
    JSON.stringify(manifest.files.map((row) => row.path).sort()) !==
      JSON.stringify(expected) ||
    JSON.stringify(await inventory(base)) !==
      JSON.stringify([...expected, "SOURCE-MANIFEST.json"].sort())
  )
    throw new Error(
      "Source snapshot has missing, duplicate or unexpected files",
    );
  for (const row of manifest.files) {
    const bytes = await regular(base, row.path);
    verifySourceContent(row.path, bytes);
    if (bytes.length !== row.bytes || digest(bytes) !== row.sha256)
      throw new Error(`Source snapshot digest mismatch: ${row.path}`);
  }
  return {
    files: manifest.files.length,
    manifestSha256: digest(await regular(base, "SOURCE-MANIFEST.json")),
  };
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  if (
    (args.length !== 1 && !(args.length === 2 && args[0] === "--verify")) ||
    !args.at(-1)
  )
    throw new Error(
      "Usage: node scripts/public-source.mjs [--verify] NEW-STAGING-PATH",
    );
  console.log(
    JSON.stringify(
      args[0] === "--verify"
        ? await verifySnapshot(resolve(args[1]))
        : await createSnapshot(root, args[0]),
      null,
      2,
    ),
  );
}
