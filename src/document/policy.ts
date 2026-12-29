import { PREF_PREFIX, type Preferences } from "../llm/settings.ts";
export type LargeDocumentPolicy = "automatic" | "ask";
export const LARGE_DOCUMENT_POLICY = PREF_PREFIX + "largeDocumentPolicy";
export function largeDocumentPolicy(value: unknown): LargeDocumentPolicy {
  return value === "ask" ? "ask" : "automatic";
}
export function readLargeDocumentPolicy(
  prefs: Preferences,
): LargeDocumentPolicy {
  return largeDocumentPolicy(prefs.get(LARGE_DOCUMENT_POLICY, true));
}
/** Asking is interactive only. Batch execution must never acquire a modal callback. */
export function largeDocumentConfirmation(
  policy: LargeDocumentPolicy,
  unattended: boolean,
  ask: () => boolean,
): boolean {
  return unattended || policy === "automatic" ? true : ask();
}
