import { bindPreferenceAutosave } from "./preferences-autosave.ts";
import { HISTORY_COLUMN } from "./history-column.ts";
import { HISTORY_LIMIT, historyLimit } from "./batch-storage.ts";
import type { Preferences } from "../llm/settings.ts";
export function bindHistoryPreferences(pane: Element, prefs: Preferences) {
  const limit = pane.querySelector<HTMLInputElement>(
    "#history-retention-limit",
  );
  const column = pane.querySelector<HTMLInputElement>(
    "#history-classification-column",
  );
  const status = pane.querySelector<HTMLElement>("#history-retention-status");
  if (!limit || !column || !status) return;
  limit.value = String(historyLimit(prefs));
  column.checked = prefs.get(HISTORY_COLUMN, true) === true;
  const write = (key: string, value: number | boolean) => {
    if (!prefs.set) throw new Error("History preferences could not be saved.");
    prefs.set(key, value, true);
  };
  bindPreferenceAutosave(
    pane,
    [
      {
        control: limit,
        save: () => {
          const value = limit.valueAsNumber;
          if (!Number.isSafeInteger(value) || value < 1 || value > 10000)
            throw new Error("Choose 1–10,000 retained jobs.");
          write(HISTORY_LIMIT, value);
        },
      },
      { control: column, save: () => write(HISTORY_COLUMN, column.checked) },
    ],
    (message) => {
      status.textContent = message;
    },
  );
}
