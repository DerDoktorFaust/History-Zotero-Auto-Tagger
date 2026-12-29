import {
  modeLabels,
  preflightCounts,
  selectPublications,
  readSelectionOptions,
  BATCH_MODE_KEY,
  type PreflightRow,
  type SelectionOptions,
  type SelectionDecision,
} from "../history/batch-selection.ts";
import type { Preferences } from "../llm/settings.ts";
import type { Cancellation } from "../llm/client.ts";

/** Native chrome window reuses the packaged review styles. Population is local
 * metadata/stat inspection; inference is unreachable until explicit Run. */
export async function openBatchSelectionWindow(
  parent: Window,
  rootURI: string,
  prefs: Preferences,
  cancel: Cancellation,
  prepare: (
    progress: (done: number, total: number) => void,
  ) => Promise<PreflightRow[]>,
  alternative?: string,
): Promise<
  { options: SelectionOptions; decisions: SelectionDecision[] } | undefined
> {
  const window = (
    parent as Window & {
      openDialog(url: string, name: string, features: string): Window;
    }
  ).openDialog(
    rootURI + "content/review.xhtml",
    "",
    "chrome,titlebar,close,centerscreen,resizable,dialog=no,width=1000,height=760",
  );
  if (!window) throw new Error("Batch selection window unavailable.");
  await new Promise<void>((resolve, reject) => {
    const start = Date.now(),
      timer = setInterval(() => {
        if (window.closed || Date.now() - start > 10000) {
          clearInterval(timer);
          cancel.cancel();
          reject(new Error("Batch selection did not load."));
        } else if (window.document.getElementById("review-root")) {
          clearInterval(timer);
          resolve();
        }
      }, 25);
  });
  const document = window.document,
    root = document.getElementById("review-root")!;
  document.title = "Batch classification selection";
  const node = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    text = "",
  ): HTMLElementTagNameMap[K] => {
    const e = document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      tag,
    ) as HTMLElementTagNameMap[K];
    e.textContent = text;
    return e;
  };
  const initial = alternative
      ? {
          mode: "new_changed" as const,
          includeConfiguration: true,
          includeReview: false,
          force: false,
        }
      : readSelectionOptions(prefs),
    mode = node("select"),
    notice = node("p"),
    summary = node("p"),
    list = node("div"),
    controls = node("div");
  mode.setAttribute("aria-label", "Batch processing mode");
  for (const [value, label] of Object.entries(modeLabels)) {
    const option = node("option", label);
    option.value = value;
    mode.append(option);
  }
  mode.value = initial.mode;
  const check = (label: string, checked: boolean) => {
    const box = node("input"),
      wrapper = node("label");
    box.type = "checkbox";
    box.checked = checked;
    wrapper.append(box, document.createTextNode(" " + label));
    return { box, wrapper };
  };
  const config = check(
    "Include classification configuration and vocabulary changes",
    initial.includeConfiguration,
  );
  const review = check(
    "When retrying, include completed classifications with unresolved scholarly review issues",
    initial.includeReview,
  );
  const force = check(
    "Force reclassification of every selected publication",
    false,
  );
  const run = node("button", "Run selected mode"),
    close = node("button", "Cancel");
  run.disabled = true;
  controls.append(run, close);
  root.replaceChildren(
    node(
      "h1",
      alternative ? "Classify with another model" : "Choose batch processing",
    ),
    node(
      "p",
      alternative
        ? `${alternative}. Compatible completed results are reused by default. Model revision is unknown unless exposed by the server. The globally active connection is preserved.`
        : "",
    ),
    node(
      "p",
      "Only your original selection is considered. Attachment inventories, file sizes and modification times are checked locally; files are not extracted or hashed. Unknown freshness is included conservatively in change-aware modes. Embedding cache eviction does not make a classification outdated. Freshness reflects this local preflight snapshot.",
    ),
    mode,
    node("p"),
    config.wrapper,
    node("p"),
    review.wrapper,
    node("p"),
    force.wrapper,
    summary,
    notice,
    controls,
    list,
  );
  let rows: PreflightRow[] = [],
    ready = false,
    settled = false;
  const options = (): SelectionOptions => ({
    mode: mode.value as SelectionOptions["mode"],
    includeConfiguration: alternative ? true : config.box.checked,
    includeReview: review.box.checked,
    force: force.box.checked,
  });
  const refresh = () => {
    if (!ready) return;
    const decisions = selectPublications(rows, options()),
      counts = preflightCounts(decisions);
    const all = force.box.checked || mode.value === "all";
    config.box.disabled = !!alternative || all || mode.value === "retry";
    review.box.disabled = all || mode.value !== "retry";
    summary.textContent = `${alternative ? (counts.previous === 0 ? "Never classified by this connection" : counts.previous === counts.total ? "Previously classified all selected publications" : "Previously classified some selected publications") + " · " : ""}${counts.total} selected · ${counts.previous} previously classified · ${counts.new} new · ${counts.changed} changed/potentially outdated (${counts.sourceChanged} source; ${counts.configurationChanged} configuration; ${counts.unknown} unknown) · ${counts.failedIncomplete} failed/incomplete · ${counts.review} requiring scholarly review · ${counts.process} to process · ${counts.skip} to skip`;
    notice.textContent =
      `Selected mode: ${force.box.checked ? "Force reclassification of all selected publications" : modeLabels[options().mode]}. ` +
      (all
        ? "All selected publications will be processed; the other filters do not exclude any publications."
        : mode.value === "retry"
          ? `Processing failures and incomplete runs are included; completed scholarly uncertainty is ${review.box.checked ? "included" : "excluded"}.`
          : `Configuration-only changes are ${config.box.checked ? "included" : "excluded"}. Unknown freshness remains eligible. Scholarly uncertainty alone is not a processing failure.`);
    list.replaceChildren();
    // Thousands of decisions remain in the plan; bound the visible preview only.
    for (const d of decisions.slice(0, 100))
      list.append(
        node(
          "p",
          `${d.process ? "Process" : "Skip"} · ${d.row.title} · ${d.row.freshness} · ${d.reason}`,
        ),
      );
    if (decisions.length > 100)
      list.append(
        node(
          "p",
          `Showing the first 100 of ${decisions.length}. The retained report includes every selected publication and skip reason.`,
        ),
      );
    run.disabled = false;
  };
  for (const e of [mode, config.box, review.box, force.box])
    e.addEventListener("change", refresh);
  const result = new Promise<
    { options: SelectionOptions; decisions: SelectionDecision[] } | undefined
  >((resolve) => {
    const cancelRun = () => {
      if (!settled) {
        settled = true;
        cancel.cancel();
        resolve(undefined);
      }
    };
    const monitor = setInterval(() => {
      if (cancel.stopped && !settled) {
        cancelRun();
        window.close();
      }
    }, 250);
    const ownerClosed = () => {
      cancelRun();
      window.close();
    };
    window.addEventListener(
      "unload",
      () => {
        clearInterval(monitor);
        parent.removeEventListener("unload", ownerClosed);
        cancelRun();
      },
      { once: true },
    );
    parent.addEventListener("unload", ownerClosed, { once: true });
    close.addEventListener("click", () => {
      cancelRun();
      window.close();
    });
    run.addEventListener("click", () => {
      if (!ready || settled || cancel.stopped) return;
      const value = options();
      if (!Object.hasOwn(modeLabels, value.mode)) return;
      try {
        prefs.set?.(
          BATCH_MODE_KEY,
          JSON.stringify({
            mode: value.mode,
            includeReview: value.includeReview,
            includeConfiguration: value.includeConfiguration,
          }),
          true,
        );
      } catch {
        notice.textContent =
          "Preferred mode could not be saved. The displayed plan remains available.";
        return;
      }
      settled = true;
      resolve({ options: value, decisions: selectPublications(rows, value) });
      window.close();
    });
  });
  void prepare((done, total) => {
    summary.textContent = `Checking selected publications locally: ${done}/${total}…`;
  })
    .then((value) => {
      if (!settled) {
        rows = value;
        ready = true;
        refresh();
      }
    })
    .catch(() => {
      if (!settled) {
        notice.textContent =
          "Preflight could not finish. No inference has run. Cancel and retry.";
      }
    });
  return result;
}
