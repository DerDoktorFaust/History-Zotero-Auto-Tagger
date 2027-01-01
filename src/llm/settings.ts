export const PREF_PREFIX = "extensions.history-zotero-auto-tagger.";
export interface Preferences {
  get(key: string, global: boolean): unknown;
  set?(key: string, value: string | number | boolean, global: boolean): void;
}

export type Provider = "lm-studio" | "basalt" | "generic";
export type StructuredMode = "auto" | "schema" | "plain";
export interface ModelSettings {
  apiBaseURL: string;
  modelIdentifier: string;
  contextTokens: number;
  generationTokens: number;
  timeoutSeconds: number;
  maxRequests: number;
  maxSeconds: number;
  thorough: boolean;
  adjudicationBatchSize?: number;
  connectionName?: string;
  provider?: Provider;
  structuredMode?: StructuredMode;
  trustedEndpoint?: string;
}

export const numericRanges = {
  contextTokens: [4096, 131072],
  generationTokens: [256, 8192],
  timeoutSeconds: [10, 600],
  maxRequests: [2, 64],
  maxSeconds: [20, 1800],
  adjudicationBatchSize: [4, 24],
} as const;

export function isValidBearerToken(token: string): boolean {
  // RFC 6750 b64token, with a colon allowed for LM Studio API tokens.
  return token.length <= 4096 && /^[A-Za-z0-9._~+/:-]+=*$/u.test(token);
}

export function endpoint(input: string): {
  base: string;
  lan: boolean;
  encrypted: boolean;
} {
  const raw = input.trim();
  if (raw.length > 2048)
    throw new Error("The API base URL exceeds 2,048 characters.");
  // Require conventional address syntax before WHATWG normalization. Refuse
  // userinfo (even empty), query/fragment delimiters, escapes, and dot segments.
  const match =
    /^(https?):\/\/(\[[0-9a-f:.]+\]|[a-z0-9.]+)(?::([0-9]{1,5}))?(\/[a-z0-9._~/-]*)?$/iu.exec(
      raw,
    );
  if (
    !match ||
    (match[3] !== undefined && Number(match[3]) < 1) ||
    match[4]?.split("/").some((part) => part === "." || part === "..")
  )
    throw new Error(
      "Enter an HTTP or HTTPS API base URL without credentials, query, fragment, or ambiguous path.",
    );
  const hostname = match[2]!.toLowerCase();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Invalid API base URL or port.");
  }
  let lan = false;
  if (hostname === "localhost") url.hostname = "127.0.0.1";
  else if (hostname.startsWith("[")) {
    if (url.hostname !== "[::1]") {
      if (!/^\[f[cd][0-9a-f]{2}:/u.test(url.hostname))
        throw new Error(
          "Only IPv6 loopback and private IPv6 unique-local addresses are supported.",
        );
      lan = true;
    }
  } else {
    const ip = hostname.split(".");
    if (
      ip.length !== 4 ||
      !ip.every((v) => /^(?:0|[1-9]\d{0,2})$/u.test(v) && Number(v) <= 255) ||
      hostname !== url.hostname
    )
      throw new Error(
        "Use localhost or an explicit private IP address. Local hostnames cannot be pinned safely.",
      );
    const [a, b] = ip.map(Number);
    if (a !== 127) {
      if (
        !(
          a === 10 ||
          (a === 172 && b! >= 16 && b! <= 31) ||
          (a === 192 && b === 168)
        )
      )
        throw new Error(
          "Use loopback or a private LAN address. Public endpoints are disabled.",
        );
      lan = true;
    }
  }
  const path = url.pathname.replace(/\/+$/u, "");
  if (
    path.includes("//") ||
    /(?:^|\/)(?:models|embeddings|chat\/completions)(?:\/|$)/iu.test(path) ||
    /(?:^|\/)v1\/v1(?:\/|$)/iu.test(path)
  )
    throw new Error(
      "Enter the API base path, without /models, /embeddings, /chat/completions, or a duplicated /v1.",
    );
  return { base: url.origin + path, lan, encrypted: url.protocol === "https:" };
}

export function trustedBase(input: string, trustedEndpoint?: string): string {
  const { base, lan } = endpoint(input);
  if (lan && trustedEndpoint !== base)
    throw new Error(
      "Explicitly trust this private LAN endpoint in the connection profile before contacting it.",
    );
  return base;
}

export function loopbackURL(input: string): string {
  try {
    return trustedBase(input);
  } catch {
    throw new Error(
      "The API URL must use a valid loopback address without credentials, query or fragment.",
    );
  }
}

/** Synchronous preference failures can occur after a backend write. Restore the
 * prior configuration when possible, without ever restoring invalidated tokens. */
export function writeConnectionPreference(
  prefs: Preferences,
  key: string,
  value: string,
  fallback: string,
): void {
  if (!prefs.set) throw new Error("Connection settings cannot be saved.");
  const previous = prefs.get(key, true);
  try {
    prefs.set(key, value, true);
  } catch {
    try {
      if (prefs.get(key, true) !== previous)
        prefs.set(
          key,
          typeof previous === "string" ? previous : fallback,
          true,
        );
    } catch {
      /* A failed rollback remains fail-closed: tokens were removed first. */
    }
    throw new Error(
      "Connection settings could not be saved. Check saved values before retrying. Removed tokens stay forgotten; reenter them if needed.",
    );
  }
}
