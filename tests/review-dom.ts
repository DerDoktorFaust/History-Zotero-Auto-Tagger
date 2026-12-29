export class ReviewTestNode {
  children: ReviewTestNode[] = [];
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  handlers = new Map<string, (() => void)[]>();
  private text = "";
  className = "";
  hidden = false;
  disabled = false;
  open = false;
  type = "";
  value = "";
  checked = false;
  constructor(readonly tagName: string) {}
  set textContent(value: string) {
    this.text = value;
    this.children = [];
  }
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join(" ");
  }
  append(...children: ReviewTestNode[]) {
    this.children.push(...children);
  }
  replaceChildren(...children: ReviewTestNode[]) {
    this.text = "";
    this.children = children;
  }
  setAttribute(key: string, value: string) {
    this.attributes[key] = value;
  }
  addEventListener(event: string, action: () => void) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), action]);
  }
  removeEventListener(event: string, action: () => void) {
    this.handlers.set(
      event,
      (this.handlers.get(event) ?? []).filter((h) => h !== action),
    );
  }
  fire(event: string) {
    this.handlers.get(event)?.forEach((h) => h());
  }
  all(): ReviewTestNode[] {
    return [this, ...this.children.flatMap((c) => c.all())];
  }
  querySelectorAll(selector = "button[data-decision]") {
    return this.all().filter(
      (n) =>
        n.tagName === "button" &&
        (selector === "button" || !!n.dataset.decision),
    );
  }
}
