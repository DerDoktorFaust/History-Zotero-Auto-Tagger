import {
  endpoint,
  isValidBearerToken,
  numericRanges,
  PREF_PREFIX,
  trustedBase,
  writeConnectionPreference,
  type ModelSettings,
  type Preferences,
  type Provider,
  type StructuredMode,
} from "./settings.ts";

export interface ConnectionProfile extends ModelSettings {
  id: string;
  connectionName: string;
  provider: Provider;
  structuredMode: StructuredMode;
  auth: "none" | "bearer";
}
export interface ProfileState {
  version: 1;
  activeId: string;
  profiles: ConnectionProfile[];
}
const KEY = PREF_PREFIX + "connections";
const INITIAL = "local-inference";
export const presets = {
  "lm-studio": {
    name: "LM Studio",
    apiBaseURL: "http://127.0.0.1:1234/v1",
    structuredMode: "auto",
  },
  basalt: {
    name: "Basalt",
    apiBaseURL: "http://127.0.0.1:8080/v1",
    structuredMode: "auto",
  },
  generic: {
    name: "OpenAI-compatible",
    apiBaseURL: "http://127.0.0.1:8000/v1",
    structuredMode: "auto",
  },
} as const;
const defaults = {
  contextTokens: 8192,
  generationTokens: 1400,
  timeoutSeconds: 90,
  maxRequests: 5,
  maxSeconds: 240,
  adjudicationBatchSize: 12,
};

export function newProfile(
  id: string,
  provider: Provider = "lm-studio",
): ConnectionProfile {
  const preset = presets[provider];
  return {
    id,
    provider,
    connectionName: preset.name,
    apiBaseURL: preset.apiBaseURL,
    structuredMode: preset.structuredMode,
    auth: "none",
    modelIdentifier: "",
    thorough: false,
    ...defaults,
  };
}

function storedProfile(raw: unknown): ConnectionProfile {
  if (!raw || typeof raw !== "object")
    throw new Error("Invalid saved inference profile.");
  const p = raw as ConnectionProfile;
  if (
    typeof p.id !== "string" ||
    !/^[a-z0-9-]{1,80}$/u.test(p.id) ||
    typeof p.connectionName !== "string" ||
    typeof p.apiBaseURL !== "string" ||
    typeof p.modelIdentifier !== "string" ||
    !Object.hasOwn(presets, p.provider) ||
    !["none", "bearer"].includes(p.auth) ||
    !["auto", "schema", "plain"].includes(p.structuredMode) ||
    typeof p.thorough !== "boolean" ||
    (p.trustedEndpoint !== undefined && typeof p.trustedEndpoint !== "string")
  )
    throw new Error("Invalid saved inference profile.");
  // Explicit serialization whitelist. Tokens and arbitrary input fields never persist.
  return {
    id: p.id,
    connectionName: p.connectionName,
    apiBaseURL: p.apiBaseURL,
    modelIdentifier: p.modelIdentifier,
    provider: p.provider,
    auth: p.auth,
    structuredMode: p.structuredMode,
    thorough: p.thorough,
    contextTokens: p.contextTokens,
    generationTokens: p.generationTokens,
    timeoutSeconds: p.timeoutSeconds,
    maxRequests: p.maxRequests,
    maxSeconds: p.maxSeconds,
    adjudicationBatchSize: p.adjudicationBatchSize ?? 12,
    ...(p.trustedEndpoint ? { trustedEndpoint: p.trustedEndpoint } : {}),
  };
}

export function readProfiles(prefs: Preferences): ProfileState {
  const saved = prefs.get(KEY, true);
  if (saved !== undefined && saved !== null && saved !== "") {
    try {
      if (typeof saved !== "string") throw new Error();
      const data = JSON.parse(saved);
      if (
        data.version !== 1 ||
        !Array.isArray(data.profiles) ||
        !data.profiles.length
      )
        throw new Error();
      const profiles = data.profiles.map(storedProfile) as ConnectionProfile[];
      if (
        new Set(profiles.map((p) => p.id)).size !== profiles.length ||
        !profiles.some((p) => p.id === data.activeId)
      )
        throw new Error();
      return { version: 1, activeId: data.activeId, profiles };
    } catch {
      throw new Error(
        "Saved inference profiles could not be read. The existing configuration was preserved.",
      );
    }
  }
  // Deterministic migration, materialized on the first profile save/selection.
  // Leave the old preferences alone, including values users may need to repair.
  const initial = newProfile(INITIAL);
  for (const key of ["apiBaseURL", "modelIdentifier"] as const) {
    const value = prefs.get(PREF_PREFIX + key, true);
    if (typeof value === "string") initial[key] = value;
  }
  for (const key of Object.keys(
    numericRanges,
  ) as (keyof typeof numericRanges)[]) {
    const value = prefs.get(PREF_PREFIX + key, true);
    if (
      typeof value === "number" ||
      (typeof value === "string" && value.trim())
    )
      initial[key] = Number(value);
  }
  initial.thorough = prefs.get(PREF_PREFIX + "thorough", true) === true;
  return { version: 1, activeId: INITIAL, profiles: [initial] };
}

export function validateProfile(
  profile: ConnectionProfile,
  requireModel = false,
): ConnectionProfile {
  const p = storedProfile(profile);
  p.connectionName = p.connectionName.trim();
  p.modelIdentifier = p.modelIdentifier.trim();
  if (
    !p.connectionName ||
    p.connectionName.length > 100 ||
    /[\p{Cc}]/u.test(p.connectionName)
  )
    throw new Error("Enter a connection name of up to 100 characters.");
  if (
    (requireModel && !p.modelIdentifier) ||
    p.modelIdentifier.length > 500 ||
    /[\p{Cc}]/u.test(p.modelIdentifier)
  )
    throw new Error(
      "Enter a valid model identifier or choose one from discovery.",
    );
  p.apiBaseURL = trustedBase(p.apiBaseURL, p.trustedEndpoint);
  p.trustedEndpoint = endpoint(p.apiBaseURL).lan ? p.apiBaseURL : undefined;
  for (const [key, [min, max]] of Object.entries(numericRanges) as [
    keyof typeof numericRanges,
    readonly [number, number],
  ][]) {
    const value = p[key];
    if (
      typeof value !== "number" ||
      !Number.isSafeInteger(value) ||
      value < min ||
      value > max
    )
      throw new Error(`Invalid ${key} (${min}–${max}).`);
  }
  if (p.generationTokens > p.contextTokens / 2)
    throw new Error(
      "Maximum output must leave at least half the context for input.",
    );
  return p;
}

export function writeProfiles(
  prefs: Preferences,
  state: ProfileState,
  credentials?: SessionCredentials,
): void {
  if (!prefs.set) throw new Error("Preferences are unavailable for writing.");
  const profiles = state.profiles.map(storedProfile);
  const baseline = readProfiles(prefs);
  const previous = baseline.profiles;
  // Delete first: a failed settings write must never revive an obsolete token.
  // If secure deletion fails, settings are left unchanged. If settings fail
  // after deletion, the prior configuration remains usable after token reentry.
  credentials?.reconcile(previous);
  credentials?.reconcile(
    profiles,
    [...previous, ...profiles].map((p) => p.id),
  );
  writeConnectionPreference(
    prefs,
    KEY,
    JSON.stringify({ version: 1, activeId: state.activeId, profiles }),
    JSON.stringify(baseline),
  );
}

export function saveProfile(
  state: ProfileState,
  profile: ConnectionProfile,
): ProfileState {
  const clean = validateProfile(profile);
  const profiles = state.profiles.some((p) => p.id === clean.id)
    ? state.profiles.map((p) => (p.id === clean.id ? clean : p))
    : [...state.profiles, clean];
  return { ...state, profiles };
}
export function selectProfile(state: ProfileState, id: string): ProfileState {
  if (!state.profiles.some((p) => p.id === id))
    throw new Error("Select a saved connection.");
  return { ...state, activeId: id };
}
export function deleteProfile(state: ProfileState, id: string): ProfileState {
  if (state.profiles.length <= 1)
    throw new Error("Keep at least one saved connection.");
  if (state.activeId === id)
    throw new Error("Activate another connection before deleting this one.");
  return { ...state, profiles: state.profiles.filter((p) => p.id !== id) };
}
export function duplicateProfile(
  profile: ConnectionProfile,
  id: string,
): ConnectionProfile {
  return {
    ...profile,
    id,
    connectionName: `${profile.connectionName.slice(0, 90)} (copy)`,
    trustedEndpoint: undefined,
  };
}

export interface SessionCredentials {
  get(profile: ConnectionProfile): string | undefined;
  set(profile: ConnectionProfile, token: string): void;
  forget(id: string): void;
  clear(): void;
  reconcile(
    profiles: readonly ConnectionProfile[],
    ids?: readonly string[] | "all",
  ): void;
}
export interface CredentialStorage {
  read(): string | undefined;
  write(value: string): void;
}
export function sessionCredentials(
  storage?: CredentialStorage,
): SessionCredentials {
  let tokens = new Map<
    string,
    { base: string; token: string; provider?: Provider }
  >();
  const saved = storage?.read();
  if (saved) {
    const entries: unknown = JSON.parse(saved);
    if (
      !Array.isArray(entries) ||
      !entries.every(
        (entry) =>
          Array.isArray(entry) &&
          entry.length === 2 &&
          typeof entry[0] === "string" &&
          entry[1] &&
          typeof entry[1].base === "string" &&
          typeof entry[1].token === "string" &&
          (entry[1].provider === undefined ||
            Object.hasOwn(presets, entry[1].provider)),
      )
    )
      throw new Error("Saved API token storage is invalid.");
    tokens = new Map(entries);
  }
  const persist = (next: typeof tokens) => {
    try {
      storage?.write(JSON.stringify([...next]));
    } catch {
      throw new Error("Secure API token storage could not be updated.");
    }
    tokens = next;
  };
  return {
    get(profile) {
      const entry = tokens.get(profile.id);
      if (
        !entry ||
        profile.auth !== "bearer" ||
        !isValidBearerToken(entry.token)
      )
        return undefined;
      const base = trustedBase(profile.apiBaseURL, profile.trustedEndpoint);
      return entry.base === base &&
        (entry.provider === undefined || entry.provider === profile.provider)
        ? entry.token
        : undefined;
    },
    set(profile, token) {
      if (profile.auth !== "bearer")
        throw new Error("Select Bearer authentication first.");
      if (!isValidBearerToken(token))
        throw new Error(
          "Enter a valid Bearer token with no spaces or line breaks.",
        );
      const next = new Map(tokens);
      next.set(profile.id, {
        base: trustedBase(profile.apiBaseURL, profile.trustedEndpoint),
        token,
        provider: profile.provider,
      });
      persist(next);
    },
    forget(id) {
      const next = new Map(tokens);
      next.delete(id);
      persist(next);
    },
    reconcile(profiles, ids = profiles.map((p) => p.id)) {
      const next = new Map(tokens);
      let changed = false;
      for (const id of new Set(ids === "all" ? tokens.keys() : ids)) {
        const entry = next.get(id);
        if (!entry) continue;
        const profile = profiles.find((p) => p.id === id);
        let valid = false;
        try {
          valid =
            !!profile &&
            profile.auth === "bearer" &&
            entry.base ===
              trustedBase(profile.apiBaseURL, profile.trustedEndpoint) &&
            (entry.provider === undefined ||
              entry.provider === profile.provider);
        } catch {
          /* Invalid or untrusted configurations cannot retain tokens. */
        }
        if (!valid) {
          next.delete(id);
          changed = true;
        } else if (entry.provider === undefined) {
          // Migrate existing endpoint-bound tokens without requiring reentry.
          next.set(id, { ...entry, provider: profile!.provider });
          changed = true;
        }
      }
      if (changed) {
        try {
          persist(next);
        } catch {
          throw new Error(
            "Obsolete API tokens could not be securely removed. Connection changes were not saved.",
          );
        }
      }
    },
    clear() {
      // Shutdown clears memory only; Forget explicitly deletes persisted tokens.
      tokens.clear();
    },
  };
}

export interface ConnectionHost {
  HistoryAutoTaggerStatistics?: import("../zotero/statistics-window.ts").StatisticsCommands;
  HistoryAutoTaggerVocabularies?: import("../vocabulary/catalog.ts").VocabularyService;
  Prefs: Preferences;
  HistoryAutoTaggerCredentials?: SessionCredentials;
}
export function connectionSnapshot(
  profile: ConnectionProfile,
  credentials?: Pick<SessionCredentials, "get">,
  requireModel = true,
) {
  const settings = Object.freeze(validateProfile(profile, requireModel));
  const token = credentials?.get(settings);
  if (settings.auth === "bearer" && !token)
    throw new Error(
      "Enter the Bearer token for this endpoint in plugin preferences. Saved tokens persist across Zotero restarts.",
    );
  return Object.freeze({ settings, token });
}
export function activeConnection(host: ConnectionHost) {
  const state = readProfiles(host.Prefs);
  host.HistoryAutoTaggerCredentials?.reconcile(state.profiles);
  return connectionSnapshot(
    state.profiles.find((p) => p.id === state.activeId)!,
    host.HistoryAutoTaggerCredentials,
  );
}
