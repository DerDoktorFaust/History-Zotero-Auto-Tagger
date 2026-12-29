import { bindPreferenceAutosave } from "./preferences-autosave.ts";
import {
  ADMISSION_KEY,
  readAdmissionLimits,
  validateAdmissionLimits,
  type AdmissionLimits,
} from "../classification/adaptive.ts";
import type { Preferences } from "../llm/settings.ts";
export function bindAdmissionPreferences(pane: Element, prefs: Preferences) {
  const find = (key: string) =>
    pane.querySelector(`#history-admission-${key}`) as HTMLInputElement;
  if (!find("maxCandidates")) return;
  const status = pane.querySelector("#history-admission-status")!;
  let limits: AdmissionLimits;
  try {
    limits = readAdmissionLimits(prefs);
  } catch {
    status.textContent =
      "Saved adaptive candidate budgets are invalid; correct them to save automatically.";
    limits = { maxCandidates: 160, maxAdditional: 32, perDimension: 8 };
  }
  const keys = ["maxCandidates", "maxAdditional", "perDimension"] as const;
  for (const key of keys) find(key).value = String(limits[key]);
  bindPreferenceAutosave(
    pane,
    keys.map((key) => ({
      control: find(key),
      save: () => {
        let current: AdmissionLimits;
        try {
          current = readAdmissionLimits(prefs);
        } catch {
          current = limits;
        }
        const next = validateAdmissionLimits({
          ...current,
          [key]: find(key).valueAsNumber,
        });
        if (!prefs.set)
          throw new Error("Admission preferences could not be saved.");
        prefs.set(ADMISSION_KEY, JSON.stringify(next), true);
        limits = next;
      },
    })),
    (message) => {
      status.textContent = message;
    },
  );
}
