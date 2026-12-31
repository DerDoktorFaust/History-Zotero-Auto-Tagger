export const pluginId = "history-auto-tagger@history-zotero-auto-tagger";
export const updateUrl =
  "https://raw.githubusercontent.com/DerDoktorFaust/History-Zotero-Auto-Tagger/main/updates.json";
export const zoteroSupport = {
  strict_min_version: "11.0",
  strict_max_version: "11.*",
};

const stableVersion = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u;
export function releaseAssetUrl(version) {
  if (typeof version !== "string" || !stableVersion.test(version))
    throw new Error("Expected a stable release version (major.minor.patch).");
  const [major, minor, patch] = version.split(".").map(Number);
  if (major < 1 || (major === 1 && (minor < 1 || (minor === 1 && patch < 1))))
    throw new Error("Automatic updates begin with version 1.1.1.");
  return (
    "https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/releases/download/" +
    `v${version}/history-zotero-auto-tagger-${version}.xpi`
  );
}

export function readUpdateEntries(manifest) {
  const updates = manifest?.addons?.[pluginId]?.updates;
  if (
    Object.keys(manifest ?? {}).join() !== "addons" ||
    Object.keys(manifest.addons ?? {}).join() !== pluginId ||
    Object.keys(manifest.addons[pluginId] ?? {}).join() !== "updates" ||
    !Array.isArray(updates)
  )
    throw new Error("Unexpected Zotero update manifest structure.");
  const seen = new Set();
  for (const entry of updates) {
    if (
      !entry ||
      seen.has(entry.version) ||
      Object.keys(entry).sort().join() !==
        "applications,update_hash,update_link,version" ||
      entry.update_link !== releaseAssetUrl(entry.version) ||
      typeof entry.update_hash !== "string" ||
      !/^sha256:[a-f0-9]{64}$/u.test(entry.update_hash) ||
      Object.keys(entry.applications ?? {}).join() !== "zotero" ||
      Object.keys(entry.applications.zotero ?? {})
        .sort()
        .join() !== "strict_max_version,strict_min_version" ||
      !Object.entries(zoteroSupport).every(
        ([key, value]) => entry.applications.zotero[key] === value,
      )
    )
      throw new Error("Invalid or duplicate Zotero update entry.");
    seen.add(entry.version);
  }
  return updates;
}
