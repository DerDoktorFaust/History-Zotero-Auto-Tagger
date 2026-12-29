/** Minimal source-only preferences fixture. Native XUL layout/keyboard behavior needs later acceptance. */
export class PreferenceNode {
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, ((event: Event) => unknown)[]>();
  children: PreferenceNode[] = [];
  textContent = "";
  value = "";
  checked = false;
  isConnected = true;
  ownerDocument!: {
    defaultView: unknown;
    createElementNS(ns: string, tag: string): PreferenceNode;
  };
  constructor(
    readonly tagName: string,
    readonly all: Map<string, PreferenceNode>,
  ) {}
  get type() {
    return (
      this.attributes.get("type") ??
      (this.tagName === "select" ? "select-one" : "")
    );
  }
  get valueAsNumber() {
    return this.value === "" ? NaN : Number(this.value);
  }
  get disabled() {
    return this.attributes.has("disabled");
  }
  set disabled(value: boolean) {
    if (value) this.attributes.set("disabled", "true");
    else this.attributes.delete("disabled");
  }
  setAttribute(key: string, value: string) {
    this.attributes.set(key, value);
  }
  getAttribute(key: string) {
    return this.attributes.get(key) ?? null;
  }
  hasAttribute(key: string) {
    return this.attributes.has(key);
  }
  removeAttribute(key: string) {
    this.attributes.delete(key);
  }
  append(...children: PreferenceNode[]) {
    this.children.push(...children);
  }
  replaceChildren(...children: PreferenceNode[]) {
    this.children = children;
  }
  querySelector(selector: string) {
    return this.all.get(selector.replace(/^#/u, "")) ?? null;
  }
  querySelectorAll(selector: string) {
    const names = selector.split(",").map((s) => s.trim());
    return [...this.all.values()].filter((node) =>
      names.includes(node.tagName),
    );
  }
  addEventListener(type: string, listener: (event: Event) => unknown) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  removeEventListener(type: string, listener: (event: Event) => unknown) {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((value) => value !== listener),
    );
  }
  dispatchEvent(event: Event) {
    for (const listener of [...(this.listeners.get(event.type) ?? [])])
      void listener(event);
    return true;
  }
  async emit(type: string) {
    const event = new Event(type);
    await Promise.all(
      (this.listeners.get(type) ?? []).map((listener) => listener(event)),
    );
  }
}
export function preferencesFixture(markup: string) {
  const nodes = new Map<string, PreferenceNode>();
  for (const match of markup.matchAll(
    /<([\w:]+)\s+([^<>]*\bid="history-[^"]+"[^<>]*)>/gu,
  )) {
    const attrs = new Map(
      [...match[2]!.matchAll(/([\w:-]+)="([^"]*)"/gu)].map((attribute) => [
        attribute[1]!,
        attribute[2]!,
      ]),
    );
    const node = new PreferenceNode(match[1]!.replace(/^html:/u, ""), nodes);
    for (const [key, value] of attrs) node.setAttribute(key, value);
    nodes.set(attrs.get("id")!, node);
  }
  const parent = new PreferenceNode("window", nodes);
  const document = {
    defaultView: {
      addEventListener: parent.addEventListener.bind(parent),
      removeEventListener: parent.removeEventListener.bind(parent),
      crypto: { randomUUID: () => "preferences-draft-fixture" },
    },
    createElementNS: (_ns: string, tag: string) =>
      new PreferenceNode(tag, nodes),
  };
  for (const node of nodes.values()) node.ownerDocument = document;
  const root = nodes.get("history-inference-pane")!;
  return {
    root: root as unknown as Element,
    nodes,
    parent,
    get: (id: string) => nodes.get(id)!,
    command: async (id: string) => {
      await nodes.get(id)!.emit("command");
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}
