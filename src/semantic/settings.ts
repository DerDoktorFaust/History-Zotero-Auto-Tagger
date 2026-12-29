import {
  defaultSemanticExpansion,
  type SemanticExpansion,
} from "../classification/admission.ts";
import {
  PREF_PREFIX,
  trustedBase,
  writeConnectionPreference,
  type Preferences,
} from "../llm/settings.ts";
import {
  newProfile,
  type ConnectionHost,
  type SessionCredentials,
} from "../llm/profiles.ts";

export interface SemanticSettings {
  enabled: boolean;
  apiBaseURL: string;
  modelIdentifier: string;
  auth: "none" | "bearer";
  trustedEndpoint?: string;
  instructionMode: "plain" | "query";
  queryInstruction: string;
  expansion?: SemanticExpansion;
}
export const SEMANTIC_KEY = PREF_PREFIX + "semanticConnection";
export const semanticDefaults: Readonly<SemanticSettings> = Object.freeze({
  enabled: false,
  apiBaseURL: "http://127.0.0.1:1234/v1",
  modelIdentifier: "text-embedding-qwen3-embedding-0.6b",
  auth: "none",
  instructionMode: "query",
  expansion: defaultSemanticExpansion,
  queryInstruction:
    "Given a scholarly historical classification, retrieve passages that substantively investigate its scope, analytical role or scholarly practice.",
});
export function validateSemanticSettings(
  raw: SemanticSettings,
  requireModel = true,
): SemanticSettings {
  if (
    !raw ||
    typeof raw.enabled !== "boolean" ||
    !["none", "bearer"].includes(raw.auth) ||
    !["plain", "query"].includes(raw.instructionMode) ||
    typeof raw.modelIdentifier !== "string" ||
    typeof raw.queryInstruction !== "string"
  )
    throw new Error(
      "Invalid semantic retrieval settings. Saved inference connections were preserved.",
    );
  const model = raw.modelIdentifier.trim(),
    instruction = raw.queryInstruction.trim();
  if (
    (requireModel && !model) ||
    model.length > 500 ||
    /[\p{Cc}]/u.test(model) ||
    instruction.length > 1000 ||
    /[\p{Cc}]/u.test(instruction) ||
    (raw.instructionMode === "query" && !instruction)
  )
    throw new Error(
      "Enter a valid embedding model and retrieval instruction, or select plain input.",
    );
  const expansion = { ...defaultSemanticExpansion };
  if (raw.expansion !== undefined) {
    if (!raw.expansion || typeof raw.expansion !== "object")
      throw new Error("Invalid semantic expansion allocations.");
    for (const key of Object.keys(expansion) as (keyof SemanticExpansion)[]) {
      const value = raw.expansion[key];
      if (!Number.isSafeInteger(value) || value < 0 || value > 12)
        throw new Error(
          "Semantic expansion allocations must be integers from 0 to 12.",
        );
      expansion[key] = value;
    }
  }
  const base = trustedBase(raw.apiBaseURL, raw.trustedEndpoint);
  return {
    enabled: raw.enabled,
    apiBaseURL: base,
    modelIdentifier: model,
    auth: raw.auth,
    ...(raw.trustedEndpoint === base ? { trustedEndpoint: base } : {}),
    instructionMode: raw.instructionMode,
    queryInstruction: instruction,
    expansion,
  };
}
export function readSemanticSettings(prefs: Preferences): SemanticSettings {
  const value = prefs.get(SEMANTIC_KEY, true);
  if (value === undefined || value === null || value === "")
    return { ...semanticDefaults };
  try {
    return validateSemanticSettings(JSON.parse(String(value)), false);
  } catch {
    throw new Error(
      "Saved semantic retrieval settings are invalid. Repair them in settings or disable semantic retrieval; inference profiles were preserved.",
    );
  }
}
export function writeSemanticSettings(
  prefs: Preferences,
  settings: SemanticSettings,
  credentials?: SessionCredentials,
) {
  if (!prefs.set) throw new Error("Semantic settings cannot be saved.");
  const valid = validateSemanticSettings(settings);
  let baseline: SemanticSettings | undefined;
  try {
    baseline = readSemanticSettings(prefs);
  } catch {
    /* Preserve the existing preferences repair path. Unreadable auth cannot retain a token. */
  }
  credentials?.reconcile(baseline ? [embeddingProfile(baseline)] : [], [
    "semantic-embedding",
  ]);
  credentials?.reconcile([embeddingProfile(valid)]);
  writeConnectionPreference(
    prefs,
    SEMANTIC_KEY,
    JSON.stringify(valid),
    JSON.stringify(baseline ?? semanticDefaults),
  );
}
/** Independent credential identity inside the existing encrypted token store. */
export function embeddingProfile(settings: SemanticSettings) {
  const s = validateSemanticSettings(settings, false);
  return {
    ...newProfile("semantic-embedding", "generic"),
    connectionName: "Semantic retrieval",
    apiBaseURL: s.apiBaseURL,
    modelIdentifier: s.modelIdentifier,
    auth: s.auth,
    trustedEndpoint: s.trustedEndpoint,
  };
}
export function semanticToken(
  host: ConnectionHost,
  settings: SemanticSettings,
): string | undefined {
  const profile = embeddingProfile(settings);
  host.HistoryAutoTaggerCredentials?.reconcile([profile]);
  const token = host.HistoryAutoTaggerCredentials?.get(profile);
  if (settings.auth === "bearer" && !token)
    throw new Error(
      "Embedding authentication requires a saved token for this endpoint.",
    );
  return token;
}

/** Configuration trust is an explicit saved decision, independent of model availability. */
export function assertSemanticAuthorization(prefs: Preferences) {
  const raw = prefs.get(SEMANTIC_KEY, true);
  if (!raw) return;
  const value = JSON.parse(String(raw));
  if (value?.enabled) trustedBase(value.apiBaseURL, value.trustedEndpoint);
}
