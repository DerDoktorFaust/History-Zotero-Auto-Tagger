import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { VocabularyCatalog } from "../src/vocabulary/catalog.ts";
import {
  VocabularyExplorer,
  explorerIndex,
  EXPLORER_PAGE_SIZE,
} from "../src/vocabulary/explorer.ts";
import {
  renderVocabularyExplorer,
  VocabularyExplorerWindow,
} from "../src/zotero/vocabulary-explorer.ts";
import { findVocabularyTag } from "../src/zotero/vocabulary-search.ts";
import { bindVocabularyPreferences } from "../src/zotero/vocabulary-preferences.ts";
import { preferencesFixture } from "./fixtures/preferences-dom.ts";
import { HistoryAutoTaggerPlugin } from "../src/zotero/plugin.ts";
import type { ItemMenuOptions } from "../src/zotero/api.ts";

const builtin = readFileSync(
  new URL("../vocabulary/scholarly-vocabulary.json", import.meta.url),
  "utf8",
);
function synthetic(n = 5) {
  return {
    schema_version: "1.1.0",
    vocabulary_version: "fixture-1",
    name: "Synthetic graph",
    created: "2026-12-27",
    description: "Test only",
    status: "custom",
    classification_rules: ["Use substantive coverage only."],
    facets: [
      {
        id: "subject",
        name: "Subjects",
        definition: "Objects",
        assignment_rule: "Use objects of inquiry.",
      },
      {
        id: "method",
        name: "Methods",
        definition: "Approaches",
        assignment_rule: "Use explicit approaches.",
      },
    ],
    term_count: n,
    terms: Array.from({ length: n }, (_, i) => ({
      id: `topic.t-${i}`,
      label:
        [
          "Disability",
          "Disability History",
          "Social History",
          "Disability Studies",
          "Straße Café",
        ][i] ?? `Term ${i}`,
      facet: i === 3 ? "method" : "subject",
      definition:
        i === 1
          ? "Historical scholarship investigating disability."
          : `Definition ${i}`,
      scope_note: `Scope ${i}`,
      aliases:
        i === 1
          ? [
              "Disabilitygeschichte",
              "Geschichte der Behinderung",
              "Incapacity history",
            ]
          : i === 4
            ? ["Équivalent français"]
            : [],
      broader: i === 1 ? ["topic.t-0", "topic.t-2"] : [],
      implies: i === 1 ? ["topic.t-0"] : [],
      related: i === 1 ? ["topic.t-3"] : i === 3 ? ["topic.t-1"] : [],
      authority_refs: [],
    })),
    contextual_search_expressions: [],
  };
}
async function setup(n = 5) {
  let saved: unknown;
  const catalog = new VocabularyCatalog(builtin, {
    read: async () => saved,
    write: async (next) => {
      saved = structuredClone(next);
    },
  });
  await catalog.initialize();
  const id = await catalog.import(JSON.stringify(synthetic(n)));
  return {
    catalog,
    id,
    model: new VocabularyExplorer(catalog, id),
    saved: () => saved,
  };
}

/** Minimal DOM with event payloads/focus for the actual explorer renderer. */
class Node {
  children: Node[] = [];
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  handlers = new Map<string, ((event: Event) => unknown)[]>();
  private text = "";
  className = "";
  value = "";
  checked = false;
  disabled = false;
  constructor(
    readonly tagName: string,
    readonly ownerDocument: Doc,
  ) {}
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join(" ");
  }
  set textContent(text: string) {
    this.text = text;
    this.children = [];
  }
  get firstElementChild() {
    return this.children[0];
  }
  append(...children: Node[]) {
    this.children.push(...children);
  }
  replaceChildren(...children: Node[]) {
    this.text = "";
    this.children = children;
  }
  setAttribute(key: string, value: string) {
    this.attributes.set(key, value);
    if (key === "value") this.value = value;
  }
  removeAttribute(key: string) {
    this.attributes.delete(key);
  }
  addEventListener(type: string, fn: (event: Event) => unknown) {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]);
  }
  async fire(type: string, event = new Event(type)) {
    await Promise.all((this.handlers.get(type) ?? []).map((fn) => fn(event)));
  }
  all(): Node[] {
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
class Doc {
  activeElement?: Node;
  title = "";
  createElementNS(_ns: string, tag: string) {
    return new Node(tag, this);
  }
}
function dom() {
  const document = new Doc();
  return new Node("main", document);
}
const button = (root: Node, label: string) =>
  root.all().find((n) => n.tagName === "button" && n.textContent === label)!;
const section = (root: Node, label: string) =>
  root
    .all()
    .find(
      (n) => n.tagName === "section" && n.children[0]?.textContent === label,
    )!;
function render(
  root: Node,
  model: VocabularyExplorer,
  copy: (text: string) => void = () => {},
  find: (text: string) => void = () => {},
) {
  return renderVocabularyExplorer(root as unknown as HTMLElement, model, {
    copy,
    find,
  });
}

test("7B browses all built-in terms using the existing cached validated engine", async () => {
  const { catalog } = await setup();
  const model = new VocabularyExplorer(catalog);
  assert.equal(model.engine, catalog.builtin);
  assert.equal(model.matches().length, catalog.builtin.vocabulary.term_count);
  assert.equal(explorerIndex(model.engine), explorerIndex(model.engine));
  assert.ok(model.results().terms.length <= EXPLORER_PAGE_SIZE);
  const root = dom(),
    view = render(root, model);
  assert.match(root.textContent, /Built-in vocabulary · Active/);
  assert.match(root.textContent, /Validated/);
  view.dispose();
});

test("7B imports and inspects inactive vocabularies without catalog writes or activation", async () => {
  const { catalog, model, id, saved } = await setup();
  const before = JSON.stringify(saved());
  assert.equal(model.vocabularyId, id);
  model.query = "history";
  model.navigate("topic.t-1");
  assert.equal(model.term?.label, "Disability History");
  assert.equal(catalog.active(), catalog.builtin);
  assert.equal(JSON.stringify(saved()), before);
});

test("7B label search prioritizes exact then prefix then partial over definitions", async () => {
  const { model } = await setup();
  const index = explorerIndex(model.engine);
  assert.equal(index.search("disability")[0]?.label, "Disability");
  assert.deepEqual(
    index.search("disability history").map((t) => t.id),
    ["topic.t-1"],
  );
  assert.ok(
    index.search("ability").some((t) => t.label === "Disability Studies"),
  );
  assert.equal(index.search("scholarship")[0]?.id, "topic.t-1");
  assert.equal(index.search("Scope 3")[0]?.id, "topic.t-3");
  assert.equal(index.search("TOPIC.T-2")[0]?.id, "topic.t-2");
});

test("7B searches synonyms, German equivalents and other existing multilingual aliases", async () => {
  const { model } = await setup();
  const index = explorerIndex(model.engine);
  for (const q of [
    "Incapacity",
    "Disabilitygeschichte",
    "GESCHICHTE DER BEHINDERUNG",
  ])
    assert.equal(index.search(q)[0]?.id, "topic.t-1");
  assert.equal(index.search("français")[0]?.id, "topic.t-4");
});

test("7B matching uses existing Unicode case folding, canonical composition and spacing", async () => {
  const { model } = await setup();
  const index = explorerIndex(model.engine);
  for (const q of [
    "STRASSE CAFÉ",
    "  Straße  Cafe\u0301 ",
    "ＳＴＲＡＳＳＥ ＣＡＦÉ",
  ])
    assert.equal(index.search(q)[0]?.id, "topic.t-4");
});

test("7B dimensions and roots operate on custom dimension IDs with no tree assumption", async () => {
  const { model } = await setup();
  model.facet = "method";
  assert.deepEqual(
    model.matches().map((t) => t.id),
    ["topic.t-3"],
  );
  model.facet = "subject";
  model.rootsOnly = true;
  assert.ok(!model.matches().some((t) => t.id === "topic.t-1"));
  assert.equal(model.matches().length, 3);
});

test("7B actual detail renderer shows only retained fields and separates relationship types", async () => {
  const { model } = await setup();
  model.navigate("topic.t-1");
  const root = dom(),
    view = render(root, model);
  for (const expected of [
    "Historical scholarship investigating disability.",
    "Scope 1",
    "Disabilitygeschichte",
    "topic.t-1",
    "Dimension assignment rule",
  ])
    assert.ok(root.textContent.includes(expected));
  for (const label of [
    "Parent terms",
    "Child terms",
    "Related terms",
    "Implies",
  ]) {
    if (label === "Child terms") assert.equal(section(root, label), undefined);
    else assert.ok(section(root, label));
  }
  assert.equal(
    section(root, "Parent terms").querySelectorAll("button").length,
    2,
  );
  assert.equal(section(root, "Implies").querySelectorAll("button").length, 1);
  assert.equal(section(root, "Historical dates"), undefined);
  assert.ok(!root.textContent.includes("German equivalent"));
  view.dispose();
});

test("7B parent/child, multiple-parent and reciprocal related navigation stays bounded", async () => {
  const { model } = await setup();
  model.navigate("topic.t-1");
  const root = dom(),
    view = render(root, model);
  await button(section(root, "Parent terms"), "Social History").fire("click");
  assert.equal(model.termId, "topic.t-2");
  await button(section(root, "Child terms"), "Disability History").fire(
    "click",
  );
  assert.equal(model.termId, "topic.t-1");
  for (let i = 0; i < 110; i++) {
    await button(section(root, "Related terms"), "Disability Studies").fire(
      "click",
    );
    await button(section(root, "Related terms"), "Disability History").fire(
      "click",
    );
  }
  assert.equal(
    section(root, "Related terms").querySelectorAll("button").length,
    1,
  );
  for (let i = 0; i < 100; i++) model.back();
  assert.equal(model.canGoBack, false);
  view.dispose();
});

test("7B relationship navigation reveals targets hidden by query, page, dimension and roots", async () => {
  const { model } = await setup();
  model.navigate("topic.t-1");
  model.query = "unmatched";
  model.facet = "method";
  model.rootsOnly = true;
  model.navigate("topic.t-2", true);
  assert.equal(model.query, "");
  assert.equal(model.facet, "");
  assert.equal(model.rootsOnly, false);
  assert.ok(model.results().terms.some((t) => t.id === model.termId));
});

test("7B empty optional fields are omitted and label/ID copy actions preserve exact values", async () => {
  const { model } = await setup();
  model.navigate("topic.t-4");
  const copied: string[] = [],
    found: string[] = [],
    root = dom();
  const view = render(
    root,
    model,
    (text) => {
      copied.push(text);
    },
    (text) => {
      found.push(text);
    },
  );
  for (const label of [
    "Copy label",
    "Copy ID",
    "Find publications with this tag…",
  ])
    await button(root, label).fire("click");
  assert.deepEqual(copied, ["Straße Café", "topic.t-4"]);
  assert.deepEqual(found, ["Straße Café"]);
  assert.equal(section(root, "Parent terms"), undefined);
  assert.ok(!root.textContent.includes("undefined"));
  view.dispose();
});

test("7B catalog switching, removal, restoration and renderer disposal reflect live changes", async () => {
  const { catalog, model, id } = await setup();
  const root = dom(),
    view = render(root, model);
  assert.match(root.textContent, /Imported vocabulary · Inactive/);
  await catalog.select(id);
  assert.match(root.textContent, /Imported vocabulary · Active/);
  await catalog.restore();
  assert.match(root.textContent, /Imported vocabulary · Inactive/);
  assert.equal(model.vocabularyId, id);
  await catalog.remove(id);
  assert.equal(model.vocabularyId, catalog.builtin.identity.id);
  assert.match(root.textContent, /Built-in vocabulary · Active/);
  view.dispose();
  const before = root.textContent;
  await catalog.import(JSON.stringify(synthetic(6)));
  assert.equal(root.textContent, before);
});

test("7B actual controls search locally, filter, navigate by keyboard and announce zero results", async () => {
  const { model } = await setup();
  const root = dom(),
    view = render(root, model);
  const search = root
    .all()
    .find(
      (n) => n.tagName === "input" && n.attributes.get("type") !== "checkbox",
    )!;
  search.value = "disability";
  await search.fire("input");
  await new Promise((r) => setTimeout(r, 130));
  assert.equal(model.results().total, 3);
  const list = root.all().find((n) => n.attributes.get("role") === "list")!;
  const rows = list.querySelectorAll("button");
  rows[0]!.focus();
  await list.fire("keydown", new KeyboardEventFixture("ArrowDown"));
  assert.equal(root.ownerDocument.activeElement, rows[1]);
  search.value = "absent-term";
  await search.fire("input");
  await new Promise((r) => setTimeout(r, 130));
  assert.match(root.textContent, /0 matching terms/);
  view.dispose();
});
class KeyboardEventFixture extends Event {
  constructor(readonly key: string) {
    super("keydown");
  }
}

test("7B 5,000 terms reuse cached search projection and render at most one result page", async () => {
  const { model } = await setup(5000);
  const root = dom(),
    view = render(root, model);
  assert.equal(model.results().total, 5000);
  const list = root.all().find((n) => n.attributes.get("role") === "list")!;
  assert.equal(list.querySelectorAll("button").length, EXPLORER_PAGE_SIZE);
  await button(root, "Next terms").fire("click");
  assert.equal(model.page, 1);
  assert.equal(list.querySelectorAll("button").length, EXPLORER_PAGE_SIZE);
  const index = explorerIndex(model.engine);
  assert.equal(index.search("Term 4999")[0]?.label, "Term 4999");
  assert.equal(explorerIndex(model.engine), index);
  model.page = 999;
  assert.ok(model.results().terms.length <= EXPLORER_PAGE_SIZE);
  view.dispose();
});

function searchHost() {
  let libraries = [1];
  const windows: unknown[] = [],
    conditions: string[][] = [];
  const host = {
    getMainWindow: () =>
      ({
        ZoteroPane: { getSelectedLibraryIDs: () => libraries },
      }) as unknown as Window & {
        ZoteroPane: { getSelectedLibraryIDs(): number[] };
      },
    Search: class {
      libraryID = 0;
      addCondition(...args: string[]) {
        conditions.push(args);
      }
      toJSON() {
        return {
          libraryID: this.libraryID,
          conditions: structuredClone(conditions),
        };
      }
    },
    openMainWindow: (options: unknown) => {
      windows.push(options);
    },
  };
  return {
    host,
    windows,
    conditions,
    select: (ids: number[]) => {
      libraries = ids;
    },
  };
}

test("7B native tag search uses literal exact condition in unsaved temporary search", () => {
  const f = searchHost();
  findVocabularyTag(f.host, 'Straße Café %_"');
  assert.deepEqual(f.conditions[0], ["tag", "is", 'Straße Café %_"']);
  assert.ok(f.conditions.some((c) => c[0] === "noChildren"));
  assert.ok(f.conditions.some((c) => c.join() === "itemType,isNot,attachment"));
  assert.deepEqual(f.windows[0], {
    libraryTabState: {
      collections: ["L1"],
      advancedSearch: {
        state: "open",
        type: "temporary",
        active: true,
        libraryID: 1,
        search: { libraryID: 1, conditions: f.conditions },
      },
    },
  });
});

test("7B tag search resolves the selected library at action time and never falls back across libraries", () => {
  const f = searchHost();
  f.select([42]);
  findVocabularyTag(f.host, "Disability");
  assert.equal(
    (f.windows[0] as { libraryTabState: { collections: string[] } })
      .libraryTabState.collections[0],
    "L42",
  );
  for (const ids of [[], [1, 42], [0], [-1]]) {
    f.select(ids);
    assert.throws(
      () => findVocabularyTag(f.host, "Disability"),
      /exactly one library/,
    );
  }
  assert.equal(f.windows.length, 1);
  assert.throws(
    () =>
      findVocabularyTag(
        {
          ...f.host,
          Search: undefined,
          getMainWindow: searchHost().host.getMainWindow,
        },
        "Disability",
      ),
    /unavailable/,
  );
});

test("7B browsing, navigation, catalog updates and details never request network or embeddings", async () => {
  const { model, catalog, id } = await setup();
  const previous = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw new Error("Network forbidden");
  };
  try {
    const root = dom(),
      view = render(root, model);
    model.query = "disability";
    model.results();
    model.navigate("topic.t-1");
    view.inspect(id);
    await catalog.select(id);
    await catalog.restore();
    await catalog.remove(id);
    assert.equal(calls, 0);
    view.dispose();
  } finally {
    globalThis.fetch = previous;
  }
});

test("7B settings entry opens the inspected inactive vocabulary without activation", async () => {
  const { catalog, id } = await setup();
  const fixture = preferencesFixture(
    readFileSync(
      new URL("../plugin/content/preferences.xhtml", import.meta.url),
      "utf8",
    ),
  );
  let opened: string | undefined;
  bindVocabularyPreferences(fixture.root, {
    Prefs: { get: () => undefined },
    HistoryAutoTaggerVocabularies: {
      catalog,
      importFile: async () => undefined,
      exportFile: async () => {},
      openExplorer: async (_parent, selected) => {
        opened = selected;
      },
    },
  });
  fixture.get("history-vocabulary-select").value = id;
  await fixture.command("history-vocabulary-explore");
  assert.equal(opened, id);
  assert.equal(catalog.active(), catalog.builtin);
});

test("7B existing plugin menu exposes the explorer independently of publication selection", async () => {
  let options: ItemMenuOptions | undefined,
    opened = 0;
  const { catalog } = await setup();
  const plugin = new HistoryAutoTaggerPlugin(
    {
      MenuManager: {
        registerMenu: (o) => {
          options = o;
          return "menu";
        },
        unregisterMenu: () => true,
      },
      PreferencePanes: { register: async () => "prefs", unregister: () => {} },
      debug: () => {},
      logError: () => {},
      HistoryAutoTaggerVocabularies: {
        catalog,
        importFile: async () => undefined,
        exportFile: async () => {},
        openExplorer: async () => {
          opened++;
        },
      },
    },
    { alert: () => {} },
  );
  await plugin.startup({
    id: "history-auto-tagger@history-zotero-auto-tagger",
    version: "test",
    rootURI: "chrome://test/",
  });
  let label = "",
    enabled = false;
  const context = {
    items: [],
    menuElem: {
      setAttribute: (_key: string, value: string) => {
        label = value;
      },
      ownerDocument: { defaultView: null },
    } as unknown as Element,
    setVisible: () => {},
    setEnabled: (value: boolean) => {
      enabled = value;
    },
  };
  const action = options!.menus.find((entry) => {
    entry.onShowing(new Event("showing"), context);
    return label === "Vocabulary Explorer…";
  })!;
  action.onShowing(new Event("showing"), context);
  assert.equal(label, "Vocabulary Explorer…");
  assert.equal(enabled, true);
  await action.onCommand(new Event("command"), context);
  assert.equal(opened, 1);
  plugin.shutdown();
});

test("7B native explorer is modeless, reuses one window and unsubscribes on close/reopen", async () => {
  const { catalog, id } = await setup();
  const windows: { root: Node; closed: boolean; close(): void }[] = [];
  const parent = {
    openDialog: (_url: string, _name: string, features: string) => {
      assert.match(features, /dialog=no/);
      const root = dom(),
        events = new EventTarget();
      const win = {
        root,
        closed: false,
        document: Object.assign(root.ownerDocument, {
          getElementById: () => root,
        }),
        focus: () => {},
        addEventListener: events.addEventListener.bind(events),
        close() {
          this.closed = true;
          events.dispatchEvent(new Event("unload"));
        },
      };
      windows.push(win);
      return win;
    },
  } as unknown as Window;
  const controller = new VocabularyExplorerWindow(catalog, {});
  await Promise.all([controller.open(parent), controller.open(parent, id)]);
  assert.equal(windows.length, 1);
  assert.match(windows[0]!.root.textContent, /Imported vocabulary · Inactive/);
  controller.close();
  assert.equal(windows[0]!.closed, true);
  await controller.open(parent);
  assert.equal(windows.length, 2);
  controller.close();
});

test("7B invalid or removed inspection targets fall back safely to the active vocabulary", async () => {
  const { catalog, id } = await setup();
  const model = new VocabularyExplorer(catalog, "missing");
  assert.equal(model.engine, catalog.builtin);
  model.inspect(id);
  await catalog.remove(id);
  model.refresh();
  assert.equal(model.engine, catalog.builtin);
  model.navigate("unknown");
  assert.equal(model.term, undefined);
});

test("7B thousands of child links are paged and source vocabulary text remains literal", async () => {
  const { catalog } = await setup();
  const source = synthetic(5000);
  source.terms[0]!.label = "<script>literal source</script>";
  for (let i = 5; i < 5000; i++) source.terms[i]!.broader = ["topic.t-0"];
  const id = await catalog.import(JSON.stringify(source));
  const model = new VocabularyExplorer(catalog, id);
  model.navigate("topic.t-0");
  const root = dom(),
    view = render(root, model);
  const children = section(root, "Child terms");
  assert.equal(children.querySelectorAll("button").length, 52);
  assert.match(children.textContent, /1–50 of 4996/);
  await button(children, "Next relationships").fire("click");
  assert.match(children.textContent, /51–100 of 4996/);
  assert.equal(children.querySelectorAll("button").length, 52);
  assert.equal(root.querySelectorAll("script").length, 0);
  assert.ok(root.textContent.includes("<script>literal source</script>"));
  view.dispose();
});

test("7B built-in calendar bounds, geographical constraints and authority references use actual source fields", async () => {
  const { catalog } = await setup();
  const model = new VocabularyExplorer(catalog);
  const root = dom();
  const calendar = model.engine.vocabulary.terms.find(
    (t) => t.historical_dates?.kind === "inclusive_calendar_bin",
  )!;
  model.navigate(calendar.id);
  let view = render(root, model);
  assert.ok(root.textContent.includes(calendar.historical_dates!.display));
  assert.ok(root.textContent.includes("Inclusive calendar bounds"));
  view.dispose();
  const geo = model.engine.vocabulary.terms.find(
    (t) => t.geographical_scope?.length,
  )!;
  model.navigate(geo.id);
  view = render(root, model);
  assert.ok(section(root, "Geographical scope"));
  view.dispose();
  const authority = model.engine.vocabulary.terms.find(
    (t) => t.authority_refs.length,
  )!;
  model.navigate(authority.id);
  view = render(root, model);
  assert.ok(root.textContent.includes(authority.authority_refs[0]!.identifier));
  view.dispose();
});

test("7B compatible unversioned imports show their retained version marker", async () => {
  const { catalog } = await setup();
  const { vocabulary_version: omitted, ...source } = synthetic();
  assert.ok(omitted);
  const id = await catalog.import(JSON.stringify(source));
  const root = dom(),
    model = new VocabularyExplorer(catalog, id),
    view = render(root, model);
  assert.match(root.textContent, /Version unversioned/);
  view.dispose();
});
