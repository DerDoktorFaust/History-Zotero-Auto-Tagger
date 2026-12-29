import assert from "node:assert/strict";
import { test } from "node:test";
import { TagManager, type TagAPI } from "../src/application/operations.ts";
import { nativeTagJournal } from "../src/zotero/tag-journal.ts";
import { openTagManagement } from "../src/zotero/tag-management-window.ts";
import {
  NativeManagedTags,
  type ManagedTagHost,
} from "../src/zotero/managed-tags.ts";
import { ReviewTestNode } from "./review-dom.ts";
import { tagKey, type NativeTag } from "../src/application/service.ts";

function fixture() {
  const root = new ReviewTestNode("main"),
    events = new EventTarget(),
    data = new Map<string, unknown>();
  const publication = {
    id: 1,
    libraryID: 1,
    key: "UI000001",
    title: "Synthetic UI publication",
  };
  let tags = [
      { tag: "to read", type: 0 },
      { tag: "automatic", type: 1 },
    ],
    saves = 0;
  const api: TagAPI = {
    libraries: () => [
      { id: 1, name: "Explicit Synthetic Library", type: "user" },
    ],
    publications: async () => [publication],
    snapshot: async () => ({
      publication,
      tags: structuredClone(tags),
      stamp: tagKey(tags),
      source: "source",
      category: "publication",
    }),
    transaction: (action) => action(),
    setTags: async (_p, value) => {
      saves++;
      tags = structuredClone(value);
    },
  };
  const journal = nativeTagJournal("/temporary", {
    exists: async (p) => data.has(p),
    readJSON: async (p) => structuredClone(data.get(p)),
    writeJSON: async (p, v) => {
      data.set(p, structuredClone(v));
    },
  });
  const manager = new TagManager(api, journal);
  const child = {
    closed: false,
    document: {
      title: "",
      getElementById: () => root,
      createElementNS: (_ns: string, tag: string) => new ReviewTestNode(tag),
    },
    addEventListener: events.addEventListener.bind(events),
    close: () => events.dispatchEvent(new Event("unload")),
  };
  return {
    root,
    manager,
    publication,
    saves: () => saves,
    tags: () => tags,
    parent: { openDialog: () => child } as unknown as Window,
  };
}
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};
const button = (root: ReviewTestNode, label: string) =>
  root
    .all()
    .find((n) => n.tagName === "button" && n.textContent.includes(label))!;

test("6B Tag Management follows grouped reference navigation and library clearing requires explicit selection and typed confirmation", async () => {
  const f = fixture();
  let typed = "wrong",
    confirmations = 0;
  const surface = await openTagManagement(
    f.parent,
    "chrome://fixture/",
    f.manager,
    [f.publication],
    {
      alert: () => {},
      confirm: () => {
        confirmations++;
        return true;
      },
      prompt: (_p, _t, _s, value) => {
        value.value = typed;
        return true;
      },
    },
    {
      proposals: async () => [],
      export: async () => {},
      importSnapshot: async () => undefined,
    },
  );
  try {
    for (const label of [
      "Tag Management",
      "Apply classifications",
      "Add proposed tags",
      "Replace generated tags",
      "Previous tag operations",
      "Remove Auto-Tagger tags",
      "Clear selected publications",
      "Clear all library tags",
    ])
      assert.ok(f.root.textContent.includes(label));
    button(f.root, "Clear all library tags").fire("click");
    await settle();
    const select = f.root.all().find((n) => n.tagName === "select")!;
    assert.equal(select.children[0]!.value, "");
    button(f.root, "Continue").fire("click");
    await settle();
    assert.equal(f.saves(), 0);
    select.value = "1";
    button(f.root, "Continue").fire("click");
    await settle();
    assert.ok(f.root.textContent.includes("Explicit Synthetic Library"));
    assert.ok(f.root.textContent.includes("2 to remove"));
    button(f.root, "Confirm operation").fire("click");
    await settle();
    assert.equal(f.saves(), 0);
    typed = "CLEAR LIBRARY 1";
    button(f.root, "Confirm operation").fire("click");
    await settle();
    assert.equal(f.saves(), 1);
    assert.equal(f.tags().length, 0);
    assert.equal(confirmations, 2);
    button(f.root, "Previous tag operations").fire("click");
    await settle();
    assert.ok(f.root.textContent.includes("Tag Application History"));
    assert.ok(button(f.root, "Restore snapshot"));
  } finally {
    surface.close();
  }
});

test("6B changed exclusion checkboxes block confirmation until the durable preview is updated", async () => {
  const f = fixture();
  const surface = await openTagManagement(
    f.parent,
    "chrome://fixture/",
    f.manager,
    [f.publication],
    { alert: () => {}, confirm: () => true },
    {
      proposals: async () => [],
      export: async () => {},
      importSnapshot: async () => undefined,
    },
  );
  try {
    button(f.root, "Clear selected publications").fire("click");
    await settle();
    const exclusion = f.root
      .all()
      .find(
        (n) => n.attributes["aria-label"] === "Preserve exact tag to read",
      )!;
    exclusion.checked = true;
    exclusion.fire("change");
    button(f.root, "Confirm operation").fire("click");
    await settle();
    assert.equal(f.saves(), 0);
    assert.ok(f.root.textContent.includes("Update exclusions"));
    button(f.root, "Update exclusions and preview").fire("click");
    await settle();
    button(f.root, "Confirm operation").fire("click");
    await settle();
    assert.deepEqual(f.tags(), [{ tag: "to read", type: 0 }]);
  } finally {
    surface.close();
  }
});

test("6B native adapter uses scoped Item APIs, bounded transactions, exact types and ordinary notifier behavior", async () => {
  let active = false,
    saves = 0,
    reloaded = 0,
    observer:
      | { notify(event: string, type: string, ids: string[]): void }
      | undefined,
    external = 0;
  const publication = {
    id: 1,
    libraryID: 1,
    key: "NATIVE01",
    title: "Synthetic native publication",
  };
  let tags: NativeTag[] = [
    { tag: "manual", type: 0 },
    { tag: "automatic", type: 1 },
  ];
  const item = {
    ...publication,
    dateModified: "2026-12-27",
    itemTypeID: 1,
    isRegularItem: () => true,
    isEditable: () => true,
    hasChanged: () => false,
    isAttachment: () => false,
    isNote: () => false,
    isAnnotation: () => false,
    getDisplayTitle: () => publication.title,
    getField: (f: string) => (f === "title" ? publication.title : ""),
    getCreatorsJSON: () => [],
    getTags: () => structuredClone(tags),
    loadDataType: async () => {},
    reload: async () => {
      reloaded++;
    },
    setTags: (values: NativeTag[]) => {
      assert.ok(active);
      tags = structuredClone(values);
    },
    save: async (options: unknown) => {
      assert.deepEqual(options, {
        skipDateModifiedUpdate: true,
        skipClientDateModifiedUpdate: true,
      });
      saves++;
    },
  };
  const host = {
    ItemTypes: { getName: () => "book" },
    Items: {
      getAsync: async () => item,
      getAll: async (...args: unknown[]) => {
        assert.deepEqual(args, [1, false, false, true]);
        return [1];
      },
    },
    Libraries: {
      get: () => ({ editable: true, libraryType: "user", name: "Synthetic" }),
      getAll: () => [
        {
          libraryID: 1,
          editable: true,
          libraryType: "user",
          name: "Synthetic",
        },
      ],
    },
    DB: {
      requireTransaction: () => assert.ok(active),
      executeTransaction: async (action: () => Promise<unknown>) => {
        assert.equal(active, false);
        active = true;
        try {
          const result = await action();
          observer?.notify("add", "item-tag", ["1-10"]);
          return result;
        } finally {
          active = false;
        }
      },
    },
    Notifier: {
      registerObserver: (value: typeof observer) => {
        observer = value;
        return "observer";
      },
      unregisterObserver: () => {},
    },
  };
  const api = new NativeManagedTags(host as unknown as ManagedTagHost),
    dispose = api.observe(() => {
      external++;
    });
  try {
    assert.deepEqual(await api.publications(1), [publication]);
    const before = await api.snapshot(publication);
    await api.transaction(() =>
      api.setTags(publication, [{ tag: "automatic", type: 1 }]),
    );
    await settle();
    assert.equal(external, 0);
    assert.equal(saves, 1);
    assert.equal((await api.snapshot(publication)).source, before.source);
    observer!.notify("remove", "item-tag", ["1-10"]);
    await settle();
    assert.equal(external, 1);
    await assert.rejects(
      api.transaction(async () => {
        await api.setTags(publication, []);
        throw new Error("rollback");
      }),
      /rollback/,
    );
    assert.equal(reloaded, 1);
    host.Libraries.get = () => ({
      editable: false,
      libraryType: "group",
      name: "Read only",
    });
    await assert.rejects(api.snapshot(publication), /read-only/);
  } finally {
    dispose();
  }
});
