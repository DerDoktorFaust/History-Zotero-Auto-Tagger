export const PREFERENCE_DEBOUNCE_MS = 450;
export interface AutosaveField {
  control: HTMLInputElement | HTMLSelectElement;
  save(): void;
}
export interface PreferenceAutosave {
  flush(): boolean;
  reset(): void;
  change(
    control: HTMLInputElement | HTMLSelectElement,
    immediate?: boolean,
  ): void;
}
export function flushPreferences(pane: Element) {
  pane.dispatchEvent(new Event("history-autosave-flush"));
}
/** Synchronous, local-only commits let blur, profile switches and unload flush
 * valid pending fields without racing asynchronous work or losing focus. */
export function bindPreferenceAutosave(
  pane: Element,
  fields: AutosaveField[],
  status: (message: string) => void,
): PreferenceAutosave {
  const pending = new Set<AutosaveField>();
  const errors = new Map<AutosaveField, HTMLElement>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const error = (field: AutosaveField, message: string) => {
    let node = errors.get(field);
    if (!node) {
      node = pane.ownerDocument.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "span",
      ) as HTMLElement;
      node.setAttribute("id", `${field.control.getAttribute("id")}-validation`);
      node.setAttribute("class", "history-validation");
      node.setAttribute("role", "status");
      if (typeof field.control.insertAdjacentElement === "function")
        field.control.insertAdjacentElement("afterend", node);
      else pane.append(node);
      errors.set(field, node);
    }
    node.textContent = message;
    if (message) {
      field.control.setAttribute("aria-invalid", "true");
      const refs = new Set(
        (field.control.getAttribute("aria-describedby") ?? "")
          .split(/\s+/u)
          .filter(Boolean),
      );
      refs.add(node.getAttribute("id")!);
      field.control.setAttribute("aria-describedby", [...refs].join(" "));
    } else field.control.removeAttribute("aria-invalid");
  };
  const flush = () => {
    cancel();
    if (closed || !pending.size) return true;
    // A second pass permits coupled valid context/output edits to settle after
    // the first field was temporarily invalid against the last persisted peer.
    for (let pass = 0; pass < 2 && pending.size; pass++) {
      let progressed = false;
      for (const field of [...pending])
        try {
          field.save();
          pending.delete(field);
          error(field, "");
          progressed = true;
        } catch (failure) {
          error(
            field,
            failure instanceof Error
              ? failure.message.slice(0, 180)
              : "Could not save this value. The last saved value was kept.",
          );
        }
      if (!progressed) break;
    }
    status(
      pending.size
        ? "Some changes were not saved. Check the highlighted fields; last valid values were kept."
        : "Saved automatically.",
    );
    return !pending.size;
  };
  const change = (control: AutosaveField["control"], immediate = false) => {
    const field = fields.find((f) => f.control === control);
    if (!field || closed) return;
    pending.add(field);
    cancel();
    if (immediate) flush();
    else {
      status("Saving…");
      timer = setTimeout(flush, PREFERENCE_DEBOUNCE_MS);
    }
  };
  const reset = () => {
    cancel();
    pending.clear();
    for (const field of errors.keys()) error(field, "");
  };
  for (const { control } of fields) {
    control.addEventListener("input", () =>
      change(
        control,
        control.type === "checkbox" ||
          control.tagName.toLowerCase() === "select",
      ),
    );
    control.addEventListener("change", () => change(control, true));
    control.addEventListener("blur", () => {
      if (pending.size) flush();
    });
  }
  const parent = pane.ownerDocument.defaultView;
  const close = () => {
    flush();
    closed = true;
    cancel();
    parent?.removeEventListener("unload", close);
    parent?.removeEventListener("pagehide", flush);
    pane.removeEventListener("history-autosave-flush", flush);
  };
  pane.addEventListener("history-autosave-flush", flush);
  pane.addEventListener("unload", close, { once: true });
  parent?.addEventListener("unload", close, { once: true });
  parent?.addEventListener("pagehide", flush);
  return { flush, reset, change };
}
