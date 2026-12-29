/** Embedded by the reproducible build; Zotero registration metadata can lag a
 * byte-replaced XPI. Historical job versions are never retroactively rewritten. */
declare const __BUILD_PLUGIN_VERSION__: string;
export function pluginVersion(reported?: string): string {
  return typeof __BUILD_PLUGIN_VERSION__ === "string"
    ? __BUILD_PLUGIN_VERSION__
    : (reported ?? "unknown");
}
