import assert from "node:assert/strict";
import { test } from "node:test";
import { PdfExtractionService, type PdfSource } from "../src/pdf/extraction.ts";
import type {
  ItemMenuContext,
  ItemMenuOptions,
  ZoteroHost,
} from "../src/zotero/api.ts";
import {
  HistoryAutoTaggerPlugin,
  PLUGIN_ID,
  PANE_ID,
} from "../src/zotero/plugin.ts";

const data = {
  id: PLUGIN_ID,
  version: "0.1.0",
  rootURI: "jar:file:///test.xpi!/",
};

function fixture(failMenu = false, source?: PdfSource, confirm = true) {
  const messages: string[] = [];
  const errors: Error[] = [];
  const menu = new Map<string, ItemMenuOptions>();
  const panes = new Set<string>();
  const host: ZoteroHost = {
    MenuManager: {
      registerMenu(options) {
        if (failMenu) return false;
        menu.set("registered-menu-key", options);
        return "registered-menu-key";
      },
      unregisterMenu: (id) => menu.delete(id),
    },
    PreferencePanes: {
      async register(options) {
        assert.equal(options.src, data.rootURI + "content/preferences.xhtml");
        panes.add(options.id);
        return options.id;
      },
      unregister(id) {
        panes.delete(id);
      },
    },
    debug: () => {},
    logError: (error) => errors.push(error),
  };
  const plugin = new HistoryAutoTaggerPlugin(
    host,
    {
      alert: (_parent, _title, text) => messages.push(text),
      confirm: (_parent, _title, text) => {
        messages.push(text);
        return confirm;
      },
      select: (_parent, _title, _text, _labels, selected) => {
        selected.value = 1;
        return true;
      },
    },
    source ? new PdfExtractionService(source) : undefined,
  );
  return { plugin, menu, panes, messages, errors };
}

test("registers and removes native UI, handles context selection, and re-enables cleanly", async () => {
  const { plugin, menu, panes, messages } = fixture();
  await plugin.startup(data);
  await plugin.startup(data);
  assert.equal(menu.size, 1);
  assert.deepEqual([...panes], [PANE_ID]);
  const action = menu.get("registered-menu-key")!.menus[0]!;
  const calls: Record<string, string | boolean> = {};
  const context: ItemMenuContext = {
    items: [
      {
        id: 7,
        libraryID: 1,
        key: "TEST0007",
        isRegularItem: () => true,
        getDisplayTitle: () => "Example monograph",
      },
    ],
    menuElem: {
      setAttribute: (_name: string, value: string) => {
        calls.label = value;
      },
      ownerDocument: { defaultView: null },
    } as unknown as Element,
    setEnabled: (value) => {
      calls.enabled = value;
    },
    setVisible: (value) => {
      calls.visible = value;
    },
  };
  action.onShowing(new Event("popupshowing"), context);
  assert.deepEqual(calls, {
    label: "Classify with AI",
    enabled: true,
    visible: true,
  });
  action.onCommand(new Event("command"), context);
  assert.match(messages[0]!, /Example monograph/);
  action.onShowing(new Event("popupshowing"), { ...context, items: [] });
  assert.equal(calls.visible, false);
  assert.equal(calls.enabled, false);
  plugin.shutdown();
  plugin.shutdown();
  assert.equal(menu.size, 0);
  assert.equal(panes.size, 0);
  action.onCommand(new Event("command"), context);
  assert.equal(messages.length, 1);
  await plugin.startup(data);
  assert.equal(menu.size, 1);
  assert.equal(panes.size, 1);
  plugin.shutdown();
});

test("rolls back a registered preference pane on menu registration failure", async () => {
  const { plugin, menu, panes, errors } = fixture(true);
  await assert.rejects(plugin.startup(data), /registration failed/);
  assert.equal(menu.size, 0);
  assert.equal(panes.size, 0);
  assert.equal(errors.length, 1);
});

test("PDF menu modes dispatch through the service and batch cancellation stops after a result", async () => {
  const calls: [number, number | null][] = [];
  const source: PdfSource = {
    discover: async (pub) => [
      {
        id: pub.id + 100,
        libraryID: pub.libraryID,
        key: "PDF1",
        title: "PDF 1",
        availability: "available",
        sizeBytes: 1,
      },
      {
        id: pub.id + 200,
        libraryID: pub.libraryID,
        key: "PDF2",
        title: "PDF 2",
        availability: "available",
        sizeBytes: 1,
      },
    ],
    extract: async (_pub, pdf, limit) => {
      calls.push([pdf.id, limit]);
      return { text: "Beispiel", extractedPages: 1, totalPages: 1 };
    },
  };
  const { plugin, menu, messages } = fixture(false, source, false);
  await plugin.startup(data);
  const [selection, limited, full, stop] = menu.get(
    "registered-menu-key",
  )!.menus;
  assert.ok(selection && limited && full && stop);
  const item = {
    id: 7,
    libraryID: 1,
    key: "PUB1",
    isRegularItem: () => true,
    getDisplayTitle: () => "Example",
  };
  let enabled: boolean | undefined;
  const context: ItemMenuContext = {
    items: [item, { ...item, id: 8, key: "PUB2" }],
    menuElem: {
      setAttribute: () => {},
      ownerDocument: { defaultView: null },
    } as unknown as Element,
    setEnabled: (value) => {
      enabled = value;
    },
    setVisible: () => {},
  };
  limited.onShowing(new Event("popupshowing"), context);
  assert.equal(enabled, true);
  await limited.onCommand(new Event("command"), context);
  assert.deepEqual(calls, [[207, 30]]);
  assert.match(messages[0]!, /Continue to the next publication/);
  await full.onCommand(new Event("command"), { ...context, items: [item] });
  assert.deepEqual(calls, [
    [207, 30],
    [207, null],
  ]);
  assert.match(messages[1]!, /Mode: Complete PDF/);
  plugin.shutdown();
});

test("the stop command keeps the diagnostic busy until the native request settles", async () => {
  let resolveWorker!: (value: unknown) => void;
  let started!: () => void;
  const began = new Promise<void>((resolve) => {
    started = resolve;
  });
  let calls = 0;
  const { plugin, menu, messages } = fixture(false, {
    discover: async (pub) => [
      {
        id: 99,
        libraryID: pub.libraryID,
        key: "PDF1",
        title: "PDF",
        availability: "available",
        sizeBytes: 1,
      },
    ],
    extract: async () => {
      calls++;
      started();
      return new Promise((resolve) => {
        resolveWorker = resolve;
      });
    },
  });
  await plugin.startup(data);
  const menus = menu.get("registered-menu-key")!.menus;
  const item = {
    id: 7,
    libraryID: 1,
    key: "PUB1",
    isRegularItem: () => true,
    getDisplayTitle: () => "Example",
  };
  let enabled: boolean | undefined;
  const context: ItemMenuContext = {
    items: [item, { ...item, id: 8, key: "PUB2" }],
    menuElem: {
      setAttribute: () => {},
      ownerDocument: { defaultView: null },
    } as unknown as Element,
    setEnabled: (value) => {
      enabled = value;
    },
    setVisible: () => {},
  };
  const running = menus[1]!.onCommand(new Event("command"), context);
  await began;
  menus[3]!.onShowing(new Event("popupshowing"), context);
  assert.equal(enabled, true);
  menus[3]!.onCommand(new Event("command"), context);
  menus[1]!.onShowing(new Event("popupshowing"), context);
  assert.equal(enabled, false);
  await menus[2]!.onCommand(new Event("command"), context);
  assert.equal(calls, 1);
  resolveWorker({
    text: "Discard after cancellation",
    extractedPages: 1,
    totalPages: 1,
  });
  await running;
  assert.equal(calls, 1);
  assert.equal(messages.length, 1);
  assert.match(messages[0]!, /Cancellation requested/);
  menus[1]!.onShowing(new Event("popupshowing"), context);
  assert.equal(enabled, true);
  plugin.shutdown();
});
