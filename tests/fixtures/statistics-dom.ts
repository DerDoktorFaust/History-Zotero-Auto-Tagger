/** Source-only DOM fixture for real statistics controls; native rendering is separate. */
export class StatisticsTestDocument {
  activeElement?: StatisticsTestNode;
  title = "";
  defaultView = {} as Window;
  createElementNS(_namespace: string, tag: string) {
    return new StatisticsTestNode(tag, this);
  }
}
export class StatisticsTestNode {
  children: StatisticsTestNode[] = [];
  attributes = new Map<string, string>();
  handlers = new Map<string, ((event: Event) => unknown)[]>();
  dataset: Record<string, string> = {};
  private text = "";
  className = "";
  value = "";
  disabled = false;
  checked = false;
  type = "";
  constructor(
    readonly tagName: string,
    readonly ownerDocument: StatisticsTestDocument,
  ) {}
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join(" ");
  }
  set textContent(text: string) {
    this.text = text;
    this.children = [];
  }
  append(...children: StatisticsTestNode[]) {
    this.children.push(...children);
  }
  replaceChildren(...children: StatisticsTestNode[]) {
    this.text = "";
    this.children = children;
  }
  setAttribute(k: string, v: string) {
    this.attributes.set(k, v);
  }
  removeAttribute(k: string) {
    this.attributes.delete(k);
  }
  getAttribute(k: string) {
    return this.attributes.get(k) ?? null;
  }
  addEventListener(type: string, fn: (event: Event) => unknown) {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]);
  }
  async fire(type: string, event = new Event(type)) {
    if (this.disabled) return;
    await Promise.all((this.handlers.get(type) ?? []).map((fn) => fn(event)));
  }
  all(): StatisticsTestNode[] {
    return [this, ...this.children.flatMap((c) => c.all())];
  }
  querySelectorAll(tag: string) {
    return this.all().filter((n) => n !== this && n.tagName === tag);
  }
  querySelector(tag: string) {
    return this.querySelectorAll(tag)[0];
  }
  focus() {
    this.ownerDocument.activeElement = this;
  }
}
export const statisticsDOM = () =>
  new StatisticsTestNode("main", new StatisticsTestDocument());
export const statisticsButton = (root: StatisticsTestNode, label: string) =>
  root.all().find((n) => n.tagName === "button" && n.textContent === label)!;
