import {
  LARGE_DOCUMENT_POLICY,
  readLargeDocumentPolicy,
} from "../document/policy.ts";
import { bindVocabularyPreferences } from "./vocabulary-preferences.ts";
import {
  bindPreferenceAutosave,
  flushPreferences,
  type PreferenceAutosave,
} from "./preferences-autosave.ts";
import { bindHistoryPreferences } from "./history-preferences.ts";
import {
  bindPreferencesOverview,
  bindPreferencesNavigation,
  explicitTestStatus,
  preferencesChanged,
} from "./preferences-overview.ts";
import { bindAdmissionPreferences } from "./admission-preferences.ts";
import { bindSemanticPreferences } from "./semantic-preferences.ts";
import { Cancellation } from "../llm/client.ts";
import { probeConnection } from "../llm/probe.ts";
import {
  connectionSnapshot,
  deleteProfile,
  duplicateProfile,
  newProfile,
  presets,
  readProfiles,
  saveProfile,
  selectProfile,
  validateProfile,
  writeProfiles,
  type ConnectionHost,
  type ConnectionProfile,
} from "../llm/profiles.ts";
import {
  endpoint,
  PREF_PREFIX,
  numericRanges,
  type Provider,
  type StructuredMode,
} from "../llm/settings.ts";
import { zoteroTransport } from "./local-transport.ts";
import type { PromptService } from "./api.ts";

declare const Zotero: ConnectionHost;
declare const Services: { prompt: PromptService };
const TITLE = "History Zotero Auto-Tagger";
const PANE = "history-inference-pane";
const HTML = "http://www.w3.org/1999/xhtml";

export function bindPane(
  pane: Element,
  host: ConnectionHost,
  prompt: PromptService,
): void {
  bindPreferencesNavigation(pane);
  bindVocabularyPreferences(pane, host);
  bindHistoryPreferences(pane, host.Prefs);
  bindSemanticPreferences(pane, host, prompt);
  bindAdmissionPreferences(pane, host.Prefs);
  const extractionPolicy = pane.querySelector(
    "#history-large-document-policy",
  ) as HTMLSelectElement | null;
  if (extractionPolicy) {
    extractionPolicy.value = readLargeDocumentPolicy(host.Prefs);
    bindPreferenceAutosave(
      pane,
      [
        {
          control: extractionPolicy,
          save: () => {
            if (
              !["automatic", "ask"].includes(extractionPolicy.value) ||
              !host.Prefs.set
            )
              throw new Error("Large-document policy could not be saved.");
            host.Prefs.set(LARGE_DOCUMENT_POLICY, extractionPolicy.value, true);
          },
        },
      ],
      (message) => {
        const status = pane.querySelector("#history-large-document-status");
        if (status) status.textContent = message;
      },
    );
  }

  bindPreferencesOverview(pane, host);
  const doc = pane.ownerDocument;
  const parent = doc.defaultView;
  const find = (name: string) => pane.querySelector(`#history-${name}`)!;
  const input = (name: string) => find(name) as HTMLInputElement;
  const select = (name: string) => find(name) as HTMLSelectElement;
  const status = (text: string) => {
    find("status").textContent = text;
  };
  const button = (name: string, action: () => void) =>
    find(name).addEventListener("command", () => {
      if (running) return;
      try {
        return action();
      } catch (error) {
        status(
          error instanceof Error
            ? error.message
            : "Unable to update the connection.",
        );
      }
    });
  let state: ReturnType<typeof readProfiles>;
  try {
    state = readProfiles(host.Prefs);
  } catch (error) {
    status(
      error instanceof Error ? error.message : "Unable to read connections.",
    );
    return;
  }
  const diagnostic = input("developerDiagnostics");
  diagnostic.checked =
    host.Prefs.get(PREF_PREFIX + "developerDiagnostics", true) === true;
  let draftId = state.activeId;
  let chosen = state.profiles.find((p) => p.id === draftId)!;
  let autosave: PreferenceAutosave | undefined = undefined;
  let running: Cancellation | undefined;
  const connectionTest = explicitTestStatus(pane, "connection", [
    "history-name",
    "history-url",
    "history-model",
    "history-provider",
    "history-auth",
    "history-token",
    "history-trust",
    "history-structured",
    "history-analysis",
    ...Object.keys(numericRanges).map((key) => "history-" + key),
  ]);
  const unload = () => {
    autosave?.flush();
    running?.cancel();
    input("token").value = "";
    parent?.removeEventListener("unload", unload);
  };
  parent?.addEventListener("unload", unload, { once: true });
  pane.addEventListener("unload", unload, { once: true });
  const badge = () => {
    connectionTest.refresh();
    const provider = select("provider").value as Provider;
    find("provider-info").textContent =
      `Suggested address: ${presets[provider].apiBaseURL}. ${provider === "lm-studio" ? "Choose the model identifier shown in LM Studio." : "If structured responses fail, review response format under Advanced."}`;
    try {
      const target = endpoint(input("url").value);
      input("trust").disabled = !target.lan;
      find("network").textContent = target.lan
        ? `Metadata and selected publication excerpts are sent to ${target.base} during classification. ${target.encrypted ? "HTTPS requires a trusted certificate matching this IP." : "HTTP is unencrypted, including API tokens and publication content. Trusting this endpoint does not encrypt traffic; the server may log or retain inputs."}`
        : "Inference uses this computer’s loopback interface.";
    } catch {
      input("trust").disabled = true;
      find("network").textContent =
        "Enter a valid loopback or private IP API base URL.";
    }
    input("token").disabled = select("auth").value !== "bearer";
    const saved = state.profiles.find((p) => p.id === draftId);
    let tokenAvailable = false;
    try {
      tokenAvailable =
        !!saved &&
        endpoint(input("url").value).base === endpoint(saved.apiBaseURL).base &&
        !!host.HistoryAutoTaggerCredentials?.get({
          ...saved,
          apiBaseURL: endpoint(saved.apiBaseURL).base,
        });
    } catch {
      /* Invalid endpoint cannot use a token. */
    }
    find("credential-status").textContent =
      select("auth").value !== "bearer"
        ? ""
        : tokenAvailable
          ? "Saved token is set."
          : "No saved token for this endpoint.";
  };
  const choose = (p: ConnectionProfile) => {
    draftId = p.id;
    chosen = p;
    autosave?.reset();
    const profiles = select("profiles");
    profiles.replaceChildren();
    for (const saved of state.profiles) {
      const row = doc.createElementNS(HTML, "option") as HTMLOptionElement;
      row.value = saved.id;
      row.textContent =
        saved.connectionName + (saved.id === state.activeId ? " (active)" : "");
      profiles.append(row);
    }
    if (!state.profiles.some((row) => row.id === p.id)) {
      const row = doc.createElementNS(HTML, "option") as HTMLOptionElement;
      row.value = p.id;
      row.textContent = "New connection (unsaved)";
      profiles.append(row);
    }
    profiles.value = p.id;
    const active = state.profiles.find((row) => row.id === state.activeId)!;
    find("active").textContent =
      `Active connection: ${active.connectionName} · ${active.modelIdentifier || "no model selected"}`;
    const editing = find("editing-connection");
    if (editing)
      editing.textContent = `Editing connection: ${p.connectionName}. Valid changes save automatically; activation is separate.`;
    input("name").value = p.connectionName;
    input("url").value = p.apiBaseURL;
    input("model").value = p.modelIdentifier;
    input("trust").checked =
      !!p.trustedEndpoint && p.trustedEndpoint === p.apiBaseURL;
    select("provider").value = p.provider;
    select("auth").value = p.auth;
    select("structured").value = p.structuredMode;
    select("analysis").value = p.thorough ? "thorough" : "balanced";
    for (const key of Object.keys(
      numericRanges,
    ) as (keyof typeof numericRanges)[])
      input(key).value = String(p[key] ?? 12);
    input("token").value = "";
    badge();
  };
  const draft = () => {
    const provider = select("provider").value as Provider;
    const p = newProfile(draftId, provider);
    p.connectionName = input("name").value;
    p.apiBaseURL = input("url").value;
    p.modelIdentifier = input("model").value;
    p.auth = select("auth").value === "bearer" ? "bearer" : "none";
    p.structuredMode = select("structured").value as StructuredMode;
    p.thorough = select("analysis").value === "thorough";
    if (input("trust").checked) p.trustedEndpoint = endpoint(p.apiBaseURL).base;
    for (const key of Object.keys(
      numericRanges,
    ) as (keyof typeof numericRanges)[])
      p[key] = input(key).valueAsNumber;
    return p;
  };
  const refreshLabels = () => {
    for (const option of Array.from(
      select("profiles").children,
    ) as HTMLOptionElement[]) {
      const p = state.profiles.find((p) => p.id === option.value);
      if (p)
        option.textContent =
          p.connectionName + (p.id === state.activeId ? " (active)" : "");
    }
    const active = state.profiles.find((p) => p.id === state.activeId)!;
    find("active").textContent =
      `Active connection: ${active.connectionName} · ${active.modelIdentifier || "no model selected"}`;
    find("editing-connection").textContent =
      `Editing connection: ${state.profiles.find((p) => p.id === draftId)?.connectionName ?? chosen.connectionName}. Valid changes save automatically; activation is separate.`;
  };
  const persist = (p: ConnectionProfile) => {
    const next = saveProfile(readProfiles(host.Prefs), p);
    try {
      writeProfiles(host.Prefs, next, host.HistoryAutoTaggerCredentials);
    } catch (error) {
      badge();
      throw error;
    }
    state = next;
    chosen = p;
    refreshLabels();
    preferencesChanged(pane);
  };
  const saveField = (name: string) => {
    if (name === "developerDiagnostics") {
      if (!host.Prefs.set) throw new Error("Preferences could not be saved.");
      host.Prefs.set(
        PREF_PREFIX + "developerDiagnostics",
        diagnostic.checked,
        true,
      );
      return;
    }
    state = readProfiles(host.Prefs);
    const baseline = state.profiles.find((p) => p.id === draftId) ?? chosen;
    const next = { ...baseline };
    if (name === "token") {
      const token = input("token").value.trim();
      if (!token) return; // A blank field leaves the current credential alone.
      const target = validateProfile({
        ...baseline,
        apiBaseURL: input("url").value,
        auth: select("auth").value as ConnectionProfile["auth"],
        trustedEndpoint: input("trust").checked
          ? endpoint(input("url").value).base
          : undefined,
      });
      if (
        target.auth !== "bearer" ||
        target.apiBaseURL !== baseline.apiBaseURL ||
        baseline.auth !== "bearer"
      )
        throw new Error(
          "Enter a valid Bearer endpoint before entering its token.",
        );
      if (
        !host.HistoryAutoTaggerCredentials ||
        !/^[A-Za-z0-9._~+/-]+=*$/u.test(token) ||
        token.length > 4096
      )
        throw new Error(
          "Enter a valid Bearer token without spaces or line breaks.",
        );
      try {
        host.HistoryAutoTaggerCredentials.set(target, token);
      } catch {
        throw new Error(
          "Unable to securely save the token. The previous token was kept.",
        );
      }
      input("token").value = "";
      badge();
      return;
    }
    if (name === "url" || name === "trust") {
      next.apiBaseURL = input("url").value;
      next.trustedEndpoint = input("trust").checked
        ? endpoint(next.apiBaseURL).base
        : undefined;
    } else if (name === "provider")
      next.provider = select("provider").value as Provider;
    else if (name === "auth")
      next.auth = select("auth").value as ConnectionProfile["auth"];
    else if (name === "structured")
      next.structuredMode = select("structured").value as StructuredMode;
    else if (name === "analysis")
      next.thorough = select("analysis").value === "thorough";
    else if (name === "name") next.connectionName = input(name).value;
    else if (name === "model") next.modelIdentifier = input(name).value;
    else next[name as keyof typeof numericRanges] = input(name).valueAsNumber;
    const valid = validateProfile(next);
    if (
      JSON.stringify(valid) !== JSON.stringify(baseline) ||
      !state.profiles.some((p) => p.id === draftId)
    )
      persist(valid);
    badge();
  };
  const saved = () => state.profiles.find((p) => p.id === draftId);
  const newId = () => `profile-${(parent?.crypto ?? crypto).randomUUID()}`;
  select("profiles").addEventListener("change", () => {
    if (running) {
      select("profiles").value = draftId;
      return;
    }
    flushPreferences(pane);
    const p = state.profiles.find((row) => row.id === select("profiles").value);
    if (p) {
      choose(p);
      status("");
    }
  });
  input("url").addEventListener("input", () => {
    input("trust").checked = false;
    input("token").value = "";
    badge();
  });
  select("auth").addEventListener("change", () => {
    input("token").value = "";
    badge();
  });
  select("provider").addEventListener("change", () => {
    // Only offer preset defaults for an untouched new profile.
    if (
      !saved() &&
      Object.values(presets).some((p) => p.apiBaseURL === input("url").value)
    ) {
      input("url").value =
        presets[select("provider").value as Provider].apiBaseURL;
      input("trust").checked = false;
      input("token").value = "";
    }
    badge();
  });
  button("new", () => {
    flushPreferences(pane);
    const profile = newProfile(newId());
    persist(profile);
    choose(profile);
    status(
      "New connection created. Changes save automatically; activation is separate.",
    );
  });
  button("copy", () => {
    flushPreferences(pane);
    const p = saved();
    if (!p) throw new Error("Choose a saved connection to duplicate.");
    choose(duplicateProfile(p, newId()));
    status(
      "Edit the copy to save it automatically. Review LAN trust and credentials separately.",
    );
  });
  button("delete", () => {
    const p = saved();
    if (!p) throw new Error("Choose a saved connection to delete.");
    const updated = deleteProfile(state, p.id);
    if (!prompt.confirm?.(parent, TITLE, `Delete ${p.connectionName}?`)) return;
    writeProfiles(host.Prefs, updated, host.HistoryAutoTaggerCredentials);
    state = updated;
    choose(state.profiles.find((row) => row.id === state.activeId)!);
    status("Connection deleted.");
    preferencesChanged(pane);
  });
  button("activate", () => {
    flushPreferences(pane);
    if (!autosave?.flush())
      throw new Error(
        "Correct highlighted connection fields before activation.",
      );
    const p = saved();
    if (!p)
      throw new Error("Complete a valid connection before activating it.");
    validateProfile(p);
    const updated = selectProfile(state, p.id);
    writeProfiles(host.Prefs, updated, host.HistoryAutoTaggerCredentials);
    state = updated;
    choose(p);
    status(
      `${p.connectionName} is active. Any running classification keeps its initial connection.`,
    );
    preferencesChanged(pane);
  });
  button("forget", () => {
    input("token").value = "";
    autosave?.flush();
    host.HistoryAutoTaggerCredentials?.forget(draftId);
    input("token").value = "";
    badge();
    status("Saved token forgotten.");
  });

  const test = async (discoverOnly: boolean) => {
    autosave?.flush();
    const cancel = new Cancellation();
    running = cancel;
    const controls = Array.from(
      pane.querySelectorAll("input, select, button"),
    ).map((element) => [element, element.getAttribute("disabled")] as const);
    try {
      // Test the current form without saving it or changing the active profile.
      const p = validateProfile(draft());
      const token = input("token").value.trim();
      const credentials = token
        ? { get: () => token }
        : host.HistoryAutoTaggerCredentials;
      const snapshot = connectionSnapshot(p, credentials, false);
      const target = endpoint(p.apiBaseURL);
      if (
        target.lan &&
        !prompt.confirm?.(
          parent,
          TITLE,
          `Contact ${p.apiBaseURL} with ${discoverOnly ? "a model listing request" : "synthetic test input only"}?${target.encrypted ? "" : " HTTP is unencrypted, including API tokens and publication content. Trusting this endpoint does not encrypt traffic; the server may log or retain inputs."}`,
        )
      )
        return;
      for (const [element] of controls)
        element.setAttribute("disabled", "true");
      status(`Checking ${p.connectionName}…`);
      const result = await probeConnection(
        snapshot.settings,
        zoteroTransport(snapshot.settings, snapshot.token),
        cancel,
        discoverOnly,
      );
      if (cancel.stopped || !pane.isConnected) return;
      const shown = result.models.slice(0, 20);
      const summary = [
        ...result.lines,
        ...(shown.length
          ? [
              "",
              "Available model IDs:",
              ...shown,
              ...(result.models.length > shown.length
                ? ["More IDs are available via Discover Models."]
                : []),
            ]
          : []),
      ].join("\n");
      status(result.lines.slice(0, 3).join(" "));
      if (!discoverOnly)
        connectionTest.record(
          `Explicit test at ${new Date().toLocaleTimeString()}: ${result.lines.join(" ")}`,
        );
      if (discoverOnly && result.models.length && prompt.select) {
        const choice = { value: 0 };
        if (
          prompt.select(
            parent,
            TITLE,
            result.lines.join("\n") +
              "\n\nChoose a model, changes save automatically.",
            result.models,
            choice,
          )
        ) {
          input("model").value =
            result.models[choice.value] ?? p.modelIdentifier;
          autosave?.change(input("model"), true);
        }
      } else prompt.alert(parent, TITLE, summary);
    } catch (error) {
      if (!discoverOnly && !cancel.stopped)
        connectionTest.record(
          "Explicit connection test failed. See the Connections message for details.",
        );
      if (!cancel.stopped && pane.isConnected)
        status(
          error instanceof Error ? error.message : "Connection test failed.",
        );
    } finally {
      for (const [element, original] of controls) {
        if (original === null) element.removeAttribute("disabled");
        else element.setAttribute("disabled", original);
      }
      if (cancel.stopped || !pane.isConnected) input("token").value = "";
      running = undefined;
      connectionTest.refresh();
    }
  };
  button("discover", () => test(true));
  button("test", () => test(false));
  choose(state.profiles.find((p) => p.id === state.activeId)!);
  const fields = [
    "name",
    "url",
    "model",
    "provider",
    "auth",
    "trust",
    "structured",
    "analysis",
    "developerDiagnostics",
    ...Object.keys(numericRanges),
    "token",
  ];
  autosave = bindPreferenceAutosave(
    pane,
    fields.map((name) => ({
      control: input(name),
      save: () => saveField(name),
    })),
    status,
  );
}

if (typeof document !== "undefined") {
  const bind = () => {
    const pane = document.getElementById(PANE);
    if (!pane) return false;
    if (!pane.hasAttribute("data-inference-bound")) {
      pane.setAttribute("data-inference-bound", "true");
      bindPane(pane, Zotero, Services.prompt);
    }
    return true;
  };
  if (!bind()) {
    const observer = new MutationObserver(() => {
      if (bind()) observer.disconnect();
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }
}
